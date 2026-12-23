// @ts-check
// The model that plays a Claude Code seat. Without --model, or with an alias such as "opus", only the session's
// own transcript names it, so the launcher's report is completed during the first turn, which can last the whole match.
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { reportConfiguration } from "../metadata.mjs";

/** The configuration reported before the match, until its model is known; in the player's private directory. */
const UNCONFIRMED = ".castellan-configuration";

/** @param {string} directory @param {ReturnType<typeof import("../metadata.mjs").launchConfiguration>} configuration */
export const rememberConfiguration = (directory, configuration) => writeFile(join(directory, UNCONFIRMED), JSON.stringify(configuration));

/** Reports the model the transcript names, once. `input` is what Claude Code gives a hook on stdin. */
export async function confirmModel(input) {
  const pending = await readFile(UNCONFIRMED, "utf8").catch(() => null);
  if (!pending) return;
  let text = "";
  for await (const chunk of input) text += chunk;
  // Claude Code may be writing the last line.
  const lines = (await readFile(JSON.parse(text).transcript_path, "utf8")).split("\n").slice(0, -1);
  // "<synthetic>" marks the messages Claude Code writes itself.
  const model = lines.map(line => JSON.parse(line).message?.model).filter(name => name && name !== "<synthetic>").at(-1);
  if (model && await reportConfiguration({ ...JSON.parse(pending), model })) await rm(UNCONFIRMED, { force: true });
}
