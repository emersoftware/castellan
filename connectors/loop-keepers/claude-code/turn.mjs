// @ts-check
// Waits for the seat's next turn, for the first message (first-turn.mjs) and for the ones the Stop hook supplies.
import { writeFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { observedSeat, seat, seatOver } from "../game.mjs";
import { turnFor } from "../turns.mjs";
import { reportActivity } from "../metadata.mjs";

const MAX_READ_FAILURES = 3;
const RETRY_MS = 1000;
/** When the last turn went out; in the player's private working directory. */
export const TURN_STAMP = ".castellan-last-turn";

/**
 * The next turn's text, or null once the seat's match is over. A lost observation is read again; a refused
 * token, or three failures in a row, rejects.
 * @param {Parameters<typeof turnFor>[1]} turn
 */
export async function nextTurn(turn) {
  const game = seat();
  for (let failures = 0; ;) {
    let observation;
    try {
      observation = await game.observation();
      failures = 0;
    } catch (error) {
      const status = /** @type {{ status?: number }} */ (error)?.status;
      console.error(`castellan claude-code: observation failed${status ? ` (HTTP ${status})` : ""}.`);
      if (status === 401 || status === 403 || ++failures >= MAX_READ_FAILURES) throw error;
      await reportActivity("connector_retry", { retryAt: new Date(Date.now() + RETRY_MS).toISOString() });
      await sleep(RETRY_MS);
      continue;
    }
    if (seatOver(observedSeat(observation))) return null;
    const text = turnFor(observation, turn);
    if (text) {
      await writeFile(TURN_STAMP, String(Date.now()));
      return text;
    }
    await sleep(1000);
  }
}
