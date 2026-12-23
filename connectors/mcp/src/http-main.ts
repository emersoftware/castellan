import { serverUrl } from "@castellan/shared";
import { mcpHttpServer } from "./http";

const port = Number(process.env.PORT ?? 4401);
const server = mcpHttpServer(serverUrl(process.env.CASTELLAN_SERVER)).listen(port, process.env.HOST ?? "0.0.0.0", () => console.log(`Castellan MCP on http://localhost:${port}/mcp`));
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => server.close(() => process.exit(0)));
