// @ts-check
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, readFile, readdir, rm, symlink } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { connectorVersion, launchConfiguration, reportConfiguration } from "../metadata.mjs";
import { serverUrl } from "../game.mjs";
import { codexMcpFlags } from "../mcp.mjs";
import { MIN_INTERVAL_MS, promptOf } from "../turns.mjs";
import { exitOf, playSeat } from "../decisions.mjs";

/** The Codex CLI to run: CASTELLAN_CODEX_BIN, else `codex` on PATH. */
export const codexBin = (env = process.env) => env.CASTELLAN_CODEX_BIN || "codex";

/** `codex exec` cut off from the host: read-only in an empty workspace, without the user's config,
 * rules, project docs, web search or built-in tools, and never asking for approval. */
export function isolatedExec({ workspace, session }) {
  return ["exec", "-s", "read-only", "-C", workspace, ...(session ? ["resume", session] : []),
    "--skip-git-repo-check", "--ignore-user-config", "--ignore-rules",
    ...["shell_tool", "unified_exec", "view_image", "browser_use", "browser_use_external", "in_app_browser", "computer_use",
      "image_generation", "apps", "plugins", "remote_plugin", "hooks", "multi_agent", "memories", "skill_search", "tool_suggest", "goals", "sleep_tool"].flatMap(f => ["--disable", f]),
    "-c", 'web_search="disabled"', "-c", "project_doc_max_bytes=0", "-c", "approval_policy=never"];
}

/** A private CODEX_HOME in root that shares only the user's Codex login, and an empty workspace. */
export async function isolatedHome(root, env = process.env) {
  const home = join(root, "home"), workspace = join(root, "workspace");
  await mkdir(home); await mkdir(workspace);
  await symlink(join(env.CODEX_HOME || join(homedir(), ".codex"), "auth.json"), join(home, "auth.json"));
  return { home, workspace };
}

function codexArgs({ workspace, session, args, prompt }) {
  return [...isolatedExec({ workspace, session }), "--json",
    ...codexMcpFlags, ...args, prompt];
}

/** The model and effort of the conversation's last turn, from Codex's own record: without `-m` only Codex knows them. */
async function playedModel(home, thread) {
  const sessions = join(home, "sessions");
  const file = (await readdir(sessions, { recursive: true })).find(name => name.endsWith(`${thread}.jsonl`));
  if (!file) return {};
  // Codex may be writing the last line.
  const records = (await readFile(join(sessions, file), "utf8")).split("\n").slice(0, -1).map(line => JSON.parse(line));
  const { model, effort } = records.filter(record => record.type === "turn_context").at(-1)?.payload ?? {};
  return { ...(model ? { model } : {}), ...(effort ? { effort } : {}) };
}

/** A turn that prints no JSON event for this long is stalled: game tools time out after 60 s, so a live
 * turn reports sooner. On 2026-11-17 gpt-6.2-astra turns went silent for 6 and 9 minutes mid-match. */
const STALLED_TURN_MS = 180_000;

/** Supplies observations, never strategy. One decision in flight per seat;
 * every later decision resumes this match's conversation. */
export async function play({ env = process.env, args = process.argv.slice(2), fetchImpl = fetch, spawnImpl = spawn,
  minIntervalMs = MIN_INTERVAL_MS, pollMs = 2000, idleMs = STALLED_TURN_MS } = {}) {
  if (env.CASTELLAN_OPEN === "1") { const { playOpen } = await import("../../open-arena/src/agent.mjs"); await playOpen(env.CASTELLAN_ARENA_SEAT); return 0; }
  if (!env.CASTELLAN_TOKEN) throw new Error("set CASTELLAN_TOKEN");
  const root = await mkdtemp(join(tmpdir(), "castellan-codex-"));
  try {
    const { home, workspace } = await isolatedHome(root, env);
    const prompt = promptOf(env);
    const configuration = launchConfiguration({ connector: "codex", args, prompt, env,
      connectorVersion: env.CASTELLAN_CONNECTOR_VERSION || await connectorVersion(codexBin(env)) });
    configuration.contextPolicy += `; stalled-turn-retry-after-${idleMs / 1000}s-silence`;
    await reportConfiguration(configuration, { env, fetchImpl });
    let modelKnown = false;
    return await playSeat({ name: "codex", prompt, env, fetchImpl, minIntervalMs, pollMs, decide: async (turn, { session, signal }) => {
      const child = spawnImpl(codexBin(env), codexArgs({ workspace, session, args, prompt: turn }), {
        cwd: workspace, env: { ...env, CASTELLAN_SERVER: serverUrl(env.CASTELLAN_SERVER), CODEX_HOME: home }, stdio: ["ignore", "pipe", "inherit"],
      });
      let thread = session, turnComplete = false;
      const code = await exitOf(child, signal, raw => {
        try {
          const event = JSON.parse(raw);
          if (event.type === "thread.started" && typeof event.thread_id === "string") thread = event.thread_id;
          if (event.type === "turn.completed") turnComplete = true;
          // Once the first turn acts, and beside it: one turn can last the whole match.
          if (event.type === "item.completed" && !modelKnown) {
            modelKnown = true;
            void playedModel(home, thread).then(played => reportConfiguration({ ...configuration, ...played }, { env, fetchImpl }))
              .catch(() => console.error("castellan codex: the model that plays could not be read."));
          }
        } catch { /* plain CLI diagnostics */ }
      }, { idleMs }).catch(error => { throw Object.assign(error, { session: thread }); });
      if (code !== 0 || !turnComplete || !thread) throw Object.assign(new Error(`Codex decision incomplete (exit ${code})`), { session: thread });
      return { session: thread };
    } });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) play().then(code => { process.exitCode = code; }, error => { console.error(error.message); process.exitCode = 1; });
