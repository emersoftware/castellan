// Records the settings of a harness without a keeper of its own: `printf '%s' "$prompt" | node report.mjs <connector> [flags]`.
import { launchConfiguration, reportConfiguration } from "./metadata.mjs";

const [connector, ...args] = process.argv.slice(2);
let prompt = "";
process.stdin.setEncoding("utf8");
for await (const part of process.stdin) prompt += part;
await reportConfiguration(launchConfiguration({ connector, args, prompt }));
