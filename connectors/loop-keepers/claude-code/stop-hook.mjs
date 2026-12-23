// The next turn in the same conversation, built and timed like every other keeper's:
// only while the match runs, and no sooner than MIN_INTERVAL_MS after the previous turn.
import { readFile, writeFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { MIN_INTERVAL_MS } from "../turns.mjs";
import { reportActivity } from "../metadata.mjs";
import { TURN_STAMP, nextTurn } from "./turn.mjs";

try {
  const since = Date.now() - (Number(await readFile(TURN_STAMP, "utf8").catch(() => "0")) || 0);
  if (since < MIN_INTERVAL_MS) await sleep(MIN_INTERVAL_MS - since);
  const turn = await nextTurn({ delivered: true, prompt: "" });
  if (turn !== null) console.log(JSON.stringify({ decision: "block", reason: turn }));
} catch {
  // Claude may exit successfully after a hook fails. The launcher must preserve this failure.
  await writeFile(".castellan-hook-failed", "The next observation could not be delivered.\n");
  await reportActivity("stopped");
  console.error("castellan claude-code: Stop hook failed; ending this seat without restarting it.");
  process.exitCode = 1;
}
