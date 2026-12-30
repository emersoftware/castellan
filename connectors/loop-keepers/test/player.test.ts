import { afterEach, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { client, newRoom, state } from "@castellan/cli";
import { replayPlayerSummaries, type ReplayFile } from "@castellan/shared";
import { startServer } from "../../cli/test/server";

const exec = promisify(execFile);
const path = (file: string) => new URL(file, import.meta.url).pathname;
const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); });

/** A home whose `codex` and `claude` are fixtures that record how they were launched and end their turn. */
async function fakeHarnesses({ signedIn = true } = {}) {
  const home = await mkdtemp(join(tmpdir(), "castellan-player-test-"));
  cleanups.push(() => rm(home, { recursive: true, force: true }));
  const capture = join(home, "launch.json");
  await mkdir(join(home, ".codex")); await writeFile(join(home, ".codex", "auth.json"), "{}");
  for (const bin of ["codex", "claude"]) {
    await writeFile(join(home, bin), `#!${process.execPath}
const fs = require("node:fs"), args = process.argv.slice(2), mcp = args.indexOf("--mcp-config");
// Claude Code's first start on a busy computer passes the version check's deadline.
if (args[0] === "--version") setTimeout(() => console.log("test-cli 1.2.3"), ${JSON.stringify(bin)} === "claude" ? 2000 : 0);
else if (args[1] === "status") process.exit(${signedIn ? 0 : 1});
else (async () => {
  const setting = name => { const found = args.find(arg => arg.startsWith("mcp_servers.castellan." + name + "=")); return found && JSON.parse(found.slice(found.indexOf("=") + 1)); };
  fs.writeFileSync(${JSON.stringify(capture)}, JSON.stringify({ args, env: process.env, mcp: mcp < 0 ? null : JSON.parse(fs.readFileSync(args[mcp + 1], "utf8")),
    gameState: setting("command") && await gameState(setting("command"), setting("args")) }));
  console.log("SECRET OPPONENT CHAT");
  console.log(JSON.stringify({ type: "thread.started", thread_id: "00000000-0000-4000-8000-000000000001" }));
  // One turn that lasts the whole match: the model must be known before it completes.
  setTimeout(() => {}, 5500);
  if (${JSON.stringify(bin)} === "codex") setTimeout(() => console.log(JSON.stringify({ type: "item.completed", item: { type: "mcp_tool_call" } })), 200);
  // Each harness records the model that plays where the real one does.
  if (${JSON.stringify(bin)} === "claude") {
    const transcript = require("node:path").join(process.cwd(), "transcript.jsonl"), hook = JSON.parse(fs.readFileSync(args[args.indexOf("--settings") + 1], "utf8")).hooks.PostToolUse[0].hooks[0].command;
    fs.writeFileSync(transcript, ["claude-served", "<synthetic>"].map(model => JSON.stringify({ type: "assistant", message: { model } }) + "\\n").join(""));
    require("node:child_process").spawnSync("sh", ["-c", hook], { input: JSON.stringify({ transcript_path: transcript }), stdio: ["pipe", "ignore", "inherit"] });
  } else {
    const sessions = require("node:path").join(process.env.CODEX_HOME, "sessions/2026");
    fs.mkdirSync(sessions, { recursive: true });
    fs.writeFileSync(sessions + "/rollout-1-00000000-0000-4000-8000-000000000001.jsonl", JSON.stringify({ type: "turn_context", payload: { model: "codex-served", effort: "low" } }) + "\\n");
  }
})();
/** Calls the configured MCP server's \`state\` tool, as the harness would. */
function gameState(command, args) {
  const server = require("node:child_process").spawn(command, args, { stdio: ["pipe", "pipe", "inherit"] });
  const send = message => server.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\\n");
  send({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } } });
  send({ method: "notifications/initialized" });
  send({ id: 2, method: "tools/call", params: { name: "state", arguments: {} } });
  return new Promise(resolve => require("node:readline").createInterface(server.stdout).on("line", line => {
    const { id, result } = JSON.parse(line);
    if (id === 2) { server.kill(); resolve(result.content[0].text); }
  }));
}
`);
    await chmod(join(home, bin), 0o700);
  }
  const env = { PATH: `${home}:${process.env.PATH}`, HOME: home, TMPDIR: tmpdir(), CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: "outer", CLAUDE_CODE_OAUTH_TOKEN: "login" };
  return { env, launch: async () => JSON.parse(await readFile(capture, "utf8")) as { args: string[]; env: Record<string, string>; mcp: any; gameState: string } };
}

async function gameServer() {
  const server = await startServer();
  cleanups.push(server.close);
  return server.url;
}

/** Who played each seat, as a finished match's replay tells it. */
const playedBy = async (url: string, id: string) => replayPlayerSummaries(await (await fetch(`${url}/replays/${id}`)).json() as ReplayFile);

const run = (command: string, args: string[], env: Record<string, string>) => exec(command, args, { env, timeout: 30_000 })
  .then((r) => ({ ...r, code: 0 }), (e) => ({ stdout: e.stdout as string, stderr: e.stderr as string, code: e.code as number }));

it("opens a match against a bot from the downloaded archive and reports its result and replay", async () => {
  const url = await gameServer(), { env, launch } = await fakeHarnesses();
  const archive = join(env.HOME, "player.tgz");
  await exec(process.execPath, [path("../bundle.mjs"), archive]);
  const site = createServer(async (req, res) => { res.end(req.url === "/player.tgz" ? await readFile(archive) : ""); }).listen(0, "127.0.0.1");
  await new Promise((resolve) => site.once("listening", resolve));
  cleanups.push(() => new Promise((resolve) => site.close(resolve)));
  const address = `http://127.0.0.1:${(site.address() as { port: number }).port}`;

  const result = await run("sh", [path("../../../packages/web/public/play.sh"), "codex", "--model", "some-model", "--bot", "eco"], { ...env, CASTELLAN_SITE: address, CASTELLAN_SERVER: url });
  expect(result.stderr).toBe("");
  expect(result.code).toBe(0);
  const room = /match (\w+) against the eco bot · watch it live: (\S+)/.exec(result.stdout)!;
  expect(room[2]).toMatch(new RegExp(`^${address}/watch/${room[1]}#spectator=\\w+$`));
  expect(result.stdout).toMatch(/match finished: you (won|lost)/);
  expect(result.stdout).toContain(`replay: ${address}/replay/${room[1]}`);
  expect((await playedBy(url, room[1]))[0]).toMatchObject({ model: "codex-served", provider: "openai", effort: "low", harness: "codex", harnessVersion: "1.2.3" });
  // What the player says or reads stays in its log, away from whoever launched it.
  expect(result.stdout).not.toContain("SECRET OPPONENT CHAT");

  const { args, env: seen, gameState } = await launch();
  expect(args).toEqual(expect.arrayContaining(["-m", "some-model", 'model_reasoning_effort="low"', "--ignore-user-config", "shell_tool",
    // Without it a turn whose server is slow to start has no game tools.
    "mcp_servers.castellan.required=true"]));
  // The packaged MCP server plays this seat.
  expect(gameState).toContain("you are p1");
  expect(args.join(" ")).not.toContain(seen.CASTELLAN_TOKEN);
}, 60_000);

it("takes the seat of a token with an isolated Claude Code outside the launching session", async () => {
  const url = await gameServer(), { env, launch } = await fakeHarnesses();
  const room = JSON.parse(await newRoom(client({ env: {}, server: url }), { json: true, names: ["me", "friend"] }));
  await state(client({ env: {}, server: url, token: room.players[1].token }));
  const result = await run(process.execPath, [path("../player.mjs"), "claude"], { ...env, CASTELLAN_SITE: "https://site.example", CASTELLAN_SERVER: url,
    CASTELLAN_TOKEN: room.players[0].token });
  expect(result.code).toBe(0);
  expect(result.stdout).toContain(`Claude Code plays p1 in match ${room.id}`);
  expect((await playedBy(url, room.id))[0]).toMatchObject({ model: "claude-served", provider: "anthropic", effort: "low", harness: "claude-code", harnessVersion: "1.2.3" });
  const { args, env: seen, mcp } = await launch();
  expect(mcp).toEqual({ mcpServers: { castellan: { command: "node", args: [path("../../mcp/bin/castellan-mcp.mjs")],
    env: { CASTELLAN_SERVER: "${CASTELLAN_SERVER:-http://localhost:4400}", CASTELLAN_TOKEN: "${CASTELLAN_TOKEN}" } } } });
  expect(args).toEqual(expect.arrayContaining(["--strict-mcp-config", "--tools", "--effort", "low"]));
  expect(seen).toMatchObject({ CASTELLAN_TOKEN: room.players[0].token, CLAUDE_CODE_OAUTH_TOKEN: "login" });
  expect(seen).not.toHaveProperty("CLAUDECODE");
  expect(seen).not.toHaveProperty("CLAUDE_CODE_SESSION_ID");
}, 60_000);

it("explains what to fix before it takes a seat", async () => {
  const url = await gameServer(), { env } = await fakeHarnesses({ signedIn: false });
  const player = (...args: string[]) => run(process.execPath, [path("../player.mjs"), ...args], { ...env, CASTELLAN_SERVER: url });
  expect((await run(process.execPath, [path("../player.mjs"), "codex"], { ...env, CASTELLAN_SERVER: url, CASTELLAN_DIRECTIVE: "x".repeat(2001) })).stderr)
    .toBe("castellan: the player's instruction has 2001 characters; the recording keeps up to 2000, so shorten it\n");
  expect(await player("codex")).toMatchObject({ code: 1, stdout: "", stderr: "castellan: Codex is not signed in; run `codex login` first\n" });
  expect((await player("gemini")).stderr).toContain("usage: play.sh codex|claude");
  expect((await player("claude", "--effort", "huge")).stderr).toContain("unknown effort huge");
  expect(await (await fetch(`${url}/rooms`)).json()).toEqual([]);
});

it("ends when the server no longer knows the seat", async () => {
  const url = await gameServer(), { env } = await fakeHarnesses();
  const result = await run(process.execPath, [path("../player.mjs"), "codex"], { ...env, CASTELLAN_SERVER: url, CASTELLAN_TOKEN: "expired" });
  expect(result.code).toBe(1);
  expect(result.stderr).toContain("401");
});
