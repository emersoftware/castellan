// After each tool call and beside the game: the first answers name the model that plays.
import { confirmModel } from "./model.mjs";

await confirmModel(process.stdin).catch(() => { /* the next call tries again */ });
