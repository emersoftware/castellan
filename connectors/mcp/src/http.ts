/**
 * The same tools over MCP's Streamable HTTP, for agents that play on a server they do not host. Stateless like the
 * tools: every request carries its player's token (`Authorization: Bearer <token>`) and gets its own MCP server.
 */
import { createServer as createHttpServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { client } from "@castellan/cli";
import { hostedMcp, routes } from "@castellan/shared";
import { connector, createServer } from "./tools";

/** The largest tool call is one `run`, 16 KiB of code; JSON may escape it to several times that. */
const MAX_BODY_BYTES = 128 * 1024;

/** Serves MCP at `/mcp`, playing on the game server at `gameServer`. */
export function mcpHttpServer(gameServer: string): Server {
  return createHttpServer((req, res) => {
    const path = req.url?.split("?")[0];
    if (path === routes.health) return void answer(res, 200, { ok: true });
    if (path !== hostedMcp) return void answer(res, 404, { error: "not found" });
    // Without sessions there is no stream to open (GET) or to end (DELETE).
    if (req.method !== "POST") return void answer(res.setHeader("allow", "POST"), 405, { error: "POST one MCP message" });
    call(gameServer, req, res).catch((error: unknown) => {
      console.error("MCP request failed:", error instanceof Error ? error.message : "unknown error");
      if (!res.headersSent) answer(res, 500, { error: "MCP request failed" });
    });
  });
}

async function call(gameServer: string, req: IncomingMessage, res: ServerResponse) {
  const token = /^Bearer (\S+)$/.exec(req.headers.authorization ?? "")?.[1];
  // The caller's token only: this process's own CASTELLAN_* environment never plays for a visitor.
  const server = createServer(client({ connector, server: gameServer, token, env: {} }));
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true, maxRequestBodySize: MAX_BODY_BYTES });
  res.on("close", () => void server.close());
  await server.connect(transport);
  await transport.handleRequest(req, res);
}

const answer = (res: ServerResponse, status: number, body: object) => {
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
};
