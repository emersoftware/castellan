// @ts-check
// How every keeper plays its seat, whatever harness makes the decisions: one decision in
// flight, each turn built from the observations since the last delivered tick, and the same
// pacing, retries and activity reports. A keeper supplies only how one decision runs.
import { setTimeout as sleep } from "node:timers/promises";
import { ApiError } from "@castellan/cli";
import { reportActivity } from "./metadata.mjs";
import { observedSeat, seat, seatOver } from "./game.mjs";
import { MIN_INTERVAL_MS, turnFor } from "./turns.mjs";

/**
 * How one keeper runs a decision. `decide` resolves with the harness conversation to resume, or rejects
 * with an error that may carry `session` (a partial conversation to keep), `fatal` (stop the seat) or
 * `retryAfterMs` (the provider asked to wait: not a failure). Aborting its `signal` must end the decision.
 * @typedef {{
 *   name: string,
 *   prompt: string,
 *   decide: (turn: string, context: { session: string | undefined, signal: AbortSignal }) => Promise<{ session: string }>,
 *   env?: NodeJS.ProcessEnv,
 *   fetchImpl?: typeof fetch,
 *   signal?: AbortSignal,
 *   minIntervalMs?: number,
 *   pollMs?: number,
 *   maxFailures?: number,
 *   backoffMs?: (failures: number) => number,
 *   warn?: (text: string) => void,
 * }} Keeper
 */

/**
 * Polls the supervisor's status, which never consumes this seat's observations, and calls `over` once
 * the seat's match has ended, so a decision in flight cannot keep the process alive. Returns a cancel function.
 * @param {{ status: () => Promise<import("@castellan/shared").SeatStatus> }} game
 * @param {number} pollMs
 * @param {() => void} over
 */
export function watchMatchEnd(game, pollMs, over) {
  /** @type {NodeJS.Timeout | undefined} */
  let timer;
  let done = false;
  const poll = async () => {
    try { if (seatOver(await game.status())) { done = true; over(); return; } } catch { /* the next poll retries */ }
    if (!done) timer = setTimeout(poll, pollMs);
  };
  timer = setTimeout(poll, pollMs);
  return () => { done = true; clearTimeout(timer); };
}

/** The server no longer takes this seat's token (its room closed): no later read will. */
const refused = error => error instanceof ApiError && (error.status === 401 || error.status === 403);

/**
 * Plays the seat until its match ends: 0 when it finished, 1 when stopped first.
 * @param {Keeper} keeper
 */
export async function playSeat({ name, prompt, decide, env = process.env, fetchImpl = fetch, signal, minIntervalMs = MIN_INTERVAL_MS, pollMs = 2000,
  maxFailures = Infinity, backoffMs = failures => Math.min(30_000, 2000 * failures), warn = text => console.error(text) }) {
  /** @type {string | undefined} */
  let session;
  let stopped = false, finished = false, lastDeliveredTick = 0, failures = 0;
  const abort = new AbortController();
  let endWatch = () => {};
  const stop = () => { stopped = true; abort.abort(); endWatch(); };
  const game = seat({ env, fetchImpl, signal: abort.signal });
  const delay = ms => sleep(ms, undefined, { signal: abort.signal });
  process.on("SIGINT", stop); process.on("SIGTERM", stop);
  signal?.addEventListener("abort", stop, { once: true });
  if (signal?.aborted) stop();
  else endWatch = watchMatchEnd(game, pollMs, () => { finished = true; stop(); });
  try {
    while (!stopped) {
      const started = Date.now();
      try {
        const observation = await game.observation(lastDeliveredTick);
        const seen = observedSeat(observation);
        if (seatOver(seen)) { finished = true; break; }
        const turn = turnFor(observation, { delivered: Boolean(session), prompt, resumed: Boolean(env.CASTELLAN_RESUME) });
        if (!turn) { await delay(1000); continue; }
        await reportActivity("deciding", { env, fetchImpl });
        ({ session } = await decide(turn, { session, signal: abort.signal }));
        if (stopped) break;
        if (Number.isFinite(seen.tick)) lastDeliveredTick = seen.tick;
        failures = 0;
        await reportActivity("between_decisions", { env, fetchImpl });
        await delay(Math.max(0, minIntervalMs - (Date.now() - started)));
      } catch (error) {
        if (stopped) break;
        const failure = /** @type {Error & { session?: string, fatal?: boolean, retryAfterMs?: number }} */ (error);
        session = failure.session ?? session;
        if (failure.retryAfterMs) {
          await reportActivity("provider_wait", { env, fetchImpl, retryAt: new Date(Date.now() + failure.retryAfterMs).toISOString() });
          warn(`castellan ${name}: ${failure.message}; waiting ${failure.retryAfterMs / 1000}s (Retry-After); the match keeps running`);
          await delay(failure.retryAfterMs).catch(() => {});
          continue;
        }
        if (refused(error) || failure.fatal || ++failures >= maxFailures) throw failure;
        const ms = backoffMs(failures);
        warn(`castellan ${name}: ${failure.message}; retry in ${ms / 1000}s, preserving session and observation cursor`);
        await reportActivity("connector_retry", { env, fetchImpl, retryAt: new Date(Date.now() + ms).toISOString() });
        await delay(ms).catch(() => {});
      }
    }
    return finished ? 0 : 1;
  } finally {
    stop();
    process.off("SIGINT", stop); process.off("SIGTERM", stop);
    signal?.removeEventListener("abort", stop);
    await reportActivity("stopped", { env, fetchImpl });
  }
}

/**
 * Splits a stream of chunks into complete lines; `end` delivers a final unterminated one.
 * @param {(line: string) => void} onLine
 */
export function lineReader(onLine) {
  let pending = "";
  return {
    /** @param {string | Buffer} chunk */
    push(chunk) { const lines = (pending + chunk).split("\n"); pending = lines.pop() ?? ""; lines.forEach(onLine); },
    end() { if (pending) onLine(pending); pending = ""; },
  };
}

/**
 * A harness process's exit code. Its stdout is echoed and split into `onLine`; aborting `signal` terminates it.
 * With `idleMs`, a process that prints nothing for that long is stopped and this rejects, so a stalled
 * turn fails like any other decision instead of holding the seat for the rest of the match.
 * @param {import("node:child_process").ChildProcess} child @param {AbortSignal} signal @param {(line: string) => void} onLine
 * @param {{ idleMs?: number }} [options]
 * @returns {Promise<number | null>}
 */
export async function exitOf(child, signal, onLine, { idleMs } = {}) {
  const lines = lineReader(onLine);
  /** @type {NodeJS.Timeout | undefined} */
  let idle;
  let stalled = false;
  const terminate = () => child.kill("SIGTERM");
  const watchIdle = () => {
    if (!idleMs) return;
    clearTimeout(idle);
    idle = setTimeout(() => {
      stalled = true;
      terminate();
      // A process that ignores SIGTERM must not keep the seat waiting either.
      setTimeout(() => child.kill("SIGKILL"), 5000).unref();
    }, idleMs);
  };
  child.stdout?.on("data", chunk => { watchIdle(); process.stdout.write(chunk); lines.push(chunk); });
  signal.addEventListener("abort", terminate, { once: true });
  if (signal.aborted) terminate();
  watchIdle();
  try {
    const code = await new Promise((resolveCode, reject) => { child.on("error", reject); child.on("close", resolveCode); });
    if (stalled) throw new Error(`no output for ${/** @type {number} */ (idleMs) / 1000} s; the stalled turn was stopped`);
    return code;
  } finally {
    clearTimeout(idle);
    signal.removeEventListener("abort", terminate);
    lines.end();
  }
}
