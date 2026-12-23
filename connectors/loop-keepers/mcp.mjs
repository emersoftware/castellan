// @ts-check
// How a keeper's harness starts the game's MCP server. It runs beside the harness, also for a player of the public
// arena: Codex reconnects in every decision, and a remote server would add seconds to each. The server reads the
// player's token from the environment, so no configuration holds it.
import { fileURLToPath } from "node:url";

// bundle.mjs puts the packaged server at this same place, one level above the module that imports this one.
const gameServer = fileURLToPath(new URL("../mcp/bin/castellan-mcp.mjs", import.meta.url));

/**
 * `codex exec` flags that add the game's MCP server. Codex waits one second for an optional server and then plays the
 * turn without its tools; it waits for a required one.
 */
export const codexMcpFlags = ['command="node"', `args=${JSON.stringify([gameServer])}`, 'env_vars=["CASTELLAN_SERVER","CASTELLAN_TOKEN"]',
  "required=true", "tool_timeout_sec=60", 'default_tools_approval_mode="approve"'].flatMap(setting => ["-c", `mcp_servers.castellan.${setting}`]);

/** Claude Code's `--mcp-config`; it fills in the ${…} values from its environment. */
export const claudeMcpConfig = { mcpServers: { castellan: { command: "node", args: [gameServer],
  env: { CASTELLAN_SERVER: "${CASTELLAN_SERVER:-http://localhost:4400}", CASTELLAN_TOKEN: "${CASTELLAN_TOKEN}" } } } };
