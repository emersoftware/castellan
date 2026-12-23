// @ts-check
// Where a keeper's harness finds the game tools: the MCP server at CASTELLAN_MCP_URL, or by default this
// repository's stdio server. Both read the player's token from CASTELLAN_TOKEN, so no configuration holds it.
import { fileURLToPath } from "node:url";

const stdioServer = fileURLToPath(new URL("../mcp/bin/castellan-mcp.mjs", import.meta.url));

/** `codex exec` flags that add the game's MCP server. */
export function codexMcpFlags(env = process.env) {
  const server = env.CASTELLAN_MCP_URL
    ? [`url=${JSON.stringify(env.CASTELLAN_MCP_URL)}`, 'bearer_token_env_var="CASTELLAN_TOKEN"']
    : ['command="node"', `args=${JSON.stringify([stdioServer])}`, 'env_vars=["CASTELLAN_SERVER","CASTELLAN_TOKEN"]'];
  return [...server, "tool_timeout_sec=60", 'default_tools_approval_mode="approve"'].flatMap(setting => ["-c", `mcp_servers.castellan.${setting}`]);
}

/** Claude Code's `--mcp-config`; it fills in the ${…} values from its environment. */
export function claudeMcpConfig(env = process.env) {
  return { mcpServers: { castellan: env.CASTELLAN_MCP_URL
    ? { type: "http", url: env.CASTELLAN_MCP_URL, headers: { Authorization: "Bearer ${CASTELLAN_TOKEN}" } }
    : { command: "node", args: [stdioServer], env: { CASTELLAN_SERVER: "${CASTELLAN_SERVER:-http://localhost:4400}", CASTELLAN_TOKEN: "${CASTELLAN_TOKEN}" } } } };
}
