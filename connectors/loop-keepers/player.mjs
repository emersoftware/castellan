// @ts-check
// One match on a server the player does not host, for `play.sh`: takes a seat (or opens a match against a bot),
// runs the ordinary keeper for Codex or Claude Code and says how the match goes. Its output is meant for whoever
// launched it, often another agent, so what the player reads and writes goes to a log and never here.
import { spawn } from "node:child_process";
import { open } from "node:fs/promises";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { ApiError, client, newRoom } from "@castellan/cli";
import { BOT_NAMES, EFFORTS, MAPS, outcomeText, pagePath, pages, routes, seatOver, winnersOf } from "@castellan/shared";
import { runDirectory, seat } from "./game.mjs";
import { directiveOf } from "./turns.mjs";

const HARNESSES = {
  codex: {
    name: "Codex", binary: "codex", login: ["login", "status"], signIn: "codex login",
    /** @param {{ model?: string, effort: string }} choice */
    flags: ({ model, effort }) => [...(model ? ["-m", model] : []), "-c", `model_reasoning_effort="${effort}"`],
  },
  claude: {
    name: "Claude Code", binary: "claude", login: ["auth", "status"], signIn: "claude auth login",
    /** @param {{ model?: string, effort: string }} choice */
    flags: ({ model, effort }) => [...(model ? ["--model", model] : []), "--effort", effort],
  },
};
const KEEPERS = { codex: "codex/play.sh", claude: "claude-code/play.sh" };
/** The clock runs while the model thinks: low effort won the experiments of October 2026. */
const DEFAULT_EFFORT = "low";
const POLL_MS = 5000;
/** A line at least this often, so whoever waits knows the match goes on. */
const PROGRESS_MS = 60_000;

const USAGE = `usage: play.sh codex|claude [--model <id>] [--effort ${EFFORTS.join("|")}] [--bot ${BOT_NAMES.join("|")}] [--map <name>]

With CASTELLAN_TOKEN it takes that seat; without it, it opens a match against --bot (default ${BOT_NAMES[0]}).`;

/** A problem the reader can fix; printed without a stack. */
class LaunchError extends Error {}

/** The harness's own session variables: a player started by another agent must not think it is part of that session. */
const SESSION_VARIABLES = /^(CLAUDECODE|CLAUDE_PID|CLAUDE_EFFORT|CLAUDE_CODE_(ENTRYPOINT|SESSION_\w+|CHILD_\w+|MESSAGING_\w+|EXECPATH|EMIT_\w+)|CODEX_(THREAD_ID|SANDBOX\w*|INTERNAL_\w+))$/;

/** @param {string[]} argv */
function choices(argv) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, options: { model: { type: "string" }, effort: { type: "string" }, bot: { type: "string" }, map: { type: "string" }, help: { type: "boolean", short: "h" } } });
  } catch (error) { throw new LaunchError(`${/** @type {Error} */ (error).message}\n\n${USAGE}`); }
  const { values: { model, effort = DEFAULT_EFFORT, bot = BOT_NAMES[0], map }, positionals: [harness, ...rest] } = parsed;
  if (parsed.values.help || !harness || !Object.hasOwn(HARNESSES, harness) || rest.length) throw new LaunchError(USAGE);
  if (!EFFORTS.some(known => known === effort)) throw new LaunchError(`unknown effort ${effort}; use ${EFFORTS.join(", ")}`);
  if (!BOT_NAMES.some(known => known === bot)) throw new LaunchError(`unknown bot ${bot}; use ${BOT_NAMES.join(", ")}`);
  if (map && !Object.hasOwn(MAPS, map)) throw new LaunchError(`unknown map ${map}; use ${Object.keys(MAPS).join(", ")}`);
  return { harness: /** @type {keyof typeof HARNESSES} */ (harness), model, effort, bot, map };
}

/** The harness is installed and signed in: a player without a model would hold its seat and never move. Both can start slowly, so nothing here has a deadline. */
async function checkHarness({ name, binary, login, signIn }) {
  const signedIn = await new Promise((resolve, reject) => spawn(binary, login, { stdio: "ignore" })
    .on("error", error => reject(new LaunchError(`${name} is not installed: ${error.message}`))).on("exit", code => resolve(code === 0)));
  if (!signedIn) throw new LaunchError(`${name} is not signed in; run \`${signIn}\` first`);
}

/** Opens a match against a bot and returns its seat's token. */
async function openMatch({ site, name, bot, map }) {
  const room = JSON.parse(await newRoom(client({ env: {}, server: process.env.CASTELLAN_SERVER }), { json: true, names: [name], bots: [bot], map }));
  console.log(`match ${room.id} against the ${bot} bot · watch it live: ${site}${room.watch}`);
  return room.players.find(player => player.token).token;
}

/** Reports the match until the keeper ends or the seat has nothing left to play. */
async function follow(game, keeperEnded) {
  let last, saidAt = 0;
  for (;;) {
    const status = await game.status().catch(error => {
      if (error instanceof ApiError && error.status === 401) throw new LaunchError("the match closed: nobody took the other seat in time, or the server restarted");
      return undefined; // a lost poll; the next one answers
    });
    if (status && (status.status !== last?.status || Date.now() - saidAt >= PROGRESS_MS)) {
      console.log(`${new Date().toLocaleTimeString("en-GB")} ${status.status}${status.status === "waiting" ? " for the other players" : ` · tick ${status.tick}`}`);
      saidAt = Date.now();
    }
    last = status ?? last;
    if (last && seatOver(last)) return last;
    if (await Promise.race([keeperEnded.then(() => true), sleep(POLL_MS, false)])) return await game.status().catch(() => last);
  }
}

async function main() {
  const { harness, ...choice } = choices(process.argv.slice(2));
  const spec = HARNESSES[harness], site = process.env.CASTELLAN_SITE ?? "";
  try { directiveOf(); } catch (error) { throw new LaunchError(/** @type {Error} */ (error).message); }
  await checkHarness(spec);
  const token = process.env.CASTELLAN_TOKEN || await openMatch({ site, name: choice.model ?? spec.name, ...choice });
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !SESSION_VARIABLES.test(name))), CASTELLAN_TOKEN: token };
  const game = seat({ env });
  const { room, player } = await game.status();

  const logPath = join(await runDirectory(harness), "player.log");
  const log = await open(logPath, "a", 0o600);
  // Its own process group, so stopping this command also stops the harness.
  const keeper = spawn("sh", [join(dirname(fileURLToPath(import.meta.url)), KEEPERS[harness]), ...spec.flags(choice)], { env, stdio: ["ignore", log.fd, log.fd], detached: true });
  const stopKeeper = () => { try { process.kill(-(/** @type {number} */ (keeper.pid)), "SIGTERM"); } catch { /* already gone */ } };
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => { stopKeeper(); process.exit(130); });
  const ended = new Promise(resolve => keeper.on("error", () => resolve(1)).on("exit", code => resolve(code ?? 1)));
  console.log(`${spec.name} plays ${player} in match ${room} at ${choice.effort} effort · log: ${logPath}`);
  try {
    const seatStatus = await follow(game, ended);
    if (!seatStatus || !seatOver(seatStatus)) throw new LaunchError(`${spec.name} stopped before the match ended; the last lines of ${logPath} say why`);
    if (seatStatus.status !== "finished") { console.log(`${player} was eliminated; the match goes on without it`); return; }
    const { outcome } = /** @type {{ outcome: import("@castellan/shared").Outcome }} */ (await client({ env: {}, server: process.env.CASTELLAN_SERVER }).get(`${routes.rooms}/${room}`));
    console.log(`match finished: ${winnersOf(outcome).includes(player) ? "you won" : "you lost"} (${outcomeText(outcome)}, ${outcome.reason})`);
    console.log(`replay: ${site}${pagePath(pages.replay, room)}`);
    // The keeper sees the end too and closes its harness; it gets a moment before it is stopped.
    await Promise.race([ended, sleep(10_000)]);
  } finally {
    stopKeeper();
    await log.close();
  }
}

main().then(() => process.exit(0), error => {
  const sandboxed = error instanceof ApiError && error.status === 0 && process.env.CODEX_SANDBOX_NETWORK_DISABLED;
  console.error(`castellan: ${sandboxed ? "this shell has no network access; run the same command with permission to use the network" : error.message}`);
  if (!(error instanceof LaunchError) && !(error instanceof ApiError)) console.error(error.stack);
  process.exit(1);
});
