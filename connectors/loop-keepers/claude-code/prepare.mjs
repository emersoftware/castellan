// Before the match: writes the player's MCP configuration to the file given first, and records what plays the seat.
import { writeFile } from "node:fs/promises";
import { claudeMcpConfig } from "../mcp.mjs";
import { connectorVersion, launchConfiguration, reportConfiguration } from "../metadata.mjs";
import { promptOf } from "../turns.mjs";

const [mcpConfig, ...args] = process.argv.slice(2);
await writeFile(mcpConfig, JSON.stringify(claudeMcpConfig()));
await reportConfiguration(launchConfiguration({ connector: "claude-code", args, prompt: promptOf(),
  connectorVersion: process.env.CASTELLAN_CONNECTOR_VERSION || await connectorVersion("claude") }));
