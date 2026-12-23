// Before the match: writes the player's MCP configuration to the file given first, and records what plays the seat.
import { writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { claudeMcpConfig } from "../mcp.mjs";
import { connectorVersion, launchConfiguration, reportConfiguration } from "../metadata.mjs";
import { promptOf } from "../turns.mjs";
import { rememberConfiguration } from "./model.mjs";

const [mcpConfig, ...args] = process.argv.slice(2);
await writeFile(mcpConfig, JSON.stringify(claudeMcpConfig));
const configuration = launchConfiguration({ connector: "claude-code", args, prompt: promptOf(),
  connectorVersion: process.env.CASTELLAN_CONNECTOR_VERSION || await connectorVersion("claude") });
await rememberConfiguration(dirname(mcpConfig), configuration);
await reportConfiguration(configuration);
