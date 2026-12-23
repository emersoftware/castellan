// The first message for `claude -p`, built and timed like every other keeper's:
// it waits until the room reaches prep, then prints the shared first turn.
// Exits 3 when the seat is already over, so play.sh does not start a session.
import { promptOf } from "../turns.mjs";
import { nextTurn } from "./turn.mjs";

const turn = await nextTurn({ delivered: false, prompt: promptOf(), resumed: Boolean(process.env.CASTELLAN_RESUME) });
if (turn === null) process.exitCode = 3;
else process.stdout.write(turn);
