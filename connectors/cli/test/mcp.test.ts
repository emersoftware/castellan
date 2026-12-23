import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { mcpHttpServer } from "@castellan/mcp/http";
import { chat, client, newRoom, state, wait } from "../src/index";
import { startServer } from "./server";

let srv: Awaited<ReturnType<typeof startServer>>;
let mcp: Client;
const bin = fileURLToPath(new URL("../../mcp/bin/castellan-mcp.mjs", import.meta.url));
const text = (r: Awaited<ReturnType<Client["callTool"]>>) => (r.content as { text: string }[])[0].text;

beforeAll(async () => {
  srv = await startServer();
  const room = JSON.parse(await newRoom(client({ server: srv.url }), { json: true, chat: false }));
  mcp = new Client({ name: "test", version: "0" });
  const env = { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", CASTELLAN_SERVER: srv.url, CASTELLAN_TOKEN: room.players[0].token };
  await mcp.connect(new StdioClientTransport({ command: process.execPath, args: [bin], env }));
});
afterAll(async () => {
  await mcp?.close();
  await srv?.close();
});

describe("castellan-mcp", () => {
  it("forwards a direct recipient and exposes direct-message guide in FFA", async () => {
    const room = JSON.parse(await newRoom(client({ server: srv.url }), { json: true, map: "quad", mode: "ffa", chat: true }));
    const clients = room.players.map((p: { token: string }) => client({ server: srv.url, token: p.token }));
    const dmMcp = new Client({ name: "dm-test", version: "0" });
    try {
      await dmMcp.connect(new StdioClientTransport({ command: process.execPath, args: [bin], env: {
        PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", CASTELLAN_SERVER: srv.url, CASTELLAN_TOKEN: room.players[0].token,
      } }));
      expect(text(await dmMcp.callTool({ name: "guide", arguments: {} }))).toContain("Four-player free-for-all");
      for (const c of clients) await state(c);
      await wait(clients[0], { seconds: 2 });
      const sent = await dmMcp.callTool({ name: "chat", arguments: { text: "MCP direct plan", to: "p3" } });
      expect(sent.isError).toBeFalsy();
      expect(text(sent)).toContain("[private to p3]");
      expect(await chat(clients[2])).toContain("MCP direct plan");
      expect(await chat(clients[1])).not.toContain("MCP direct plan");
      expect(await chat(clients[3])).not.toContain("MCP direct plan");
      // Repeated reads are independent; chat stays in its own preview.
      await dmMcp.callTool({ name: "state", arguments: {} });
      const next = text(await dmMcp.callTool({ name: "state", arguments: {} }));
      expect(next).toContain("chat (last 5 visible messages):");
      expect(next).toContain("Use chat without text to read the full visible history.");
      expect(next.match(/MCP direct plan/g)).toHaveLength(1);
      expect(next).toContain("[private to p3]");
      const last = JSON.parse(await state(clients[2], { json: true }));
      const recipient = JSON.parse(await state(clients[2], { json: true, since: last.tick }));
      expect(recipient.events.some((e: { type: string }) => e.type === "chat")).toBe(false);
      expect(recipient.chat).toEqual({ enabled: true, messages: [expect.objectContaining({ from: "p1", to: "p3", text: "MCP direct plan" })] });
      expect(await wait(clients[2], { seconds: 0 })).toContain("MCP direct plan");
      for (const other of [clients[1], clients[3]]) {
        expect(await state(other)).not.toContain("MCP direct plan");
        expect(JSON.parse(await state(other, { json: true })).chat).toEqual({ enabled: true, messages: [] });
      }
    } finally {
      await dmMcp.close();
    }
  });

  it("exposes and forwards the private team channel", async () => {
    const room = JSON.parse(await newRoom(client({ server: srv.url }), { json: true, names: ["a", "b", "c", "d"], map: "quad", chat: true }));
    const clients = room.players.map((p: { token: string }) => client({ server: srv.url, token: p.token }));
    const teamMcp = new Client({ name: "team-test", version: "0" });
    try {
      await teamMcp.connect(new StdioClientTransport({ command: process.execPath, args: [bin], env: {
        PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", CASTELLAN_SERVER: srv.url, CASTELLAN_TOKEN: room.players[0].token,
      } }));
      for (const c of clients) await state(c);
      await wait(clients[0], { seconds: 2 });
      const sent = await teamMcp.callTool({ name: "chat", arguments: { text: "MCP private plan", channel: "team" } });
      expect(sent.isError).toBeFalsy();
      expect(text(sent)).toContain("[team]");
      expect(text(sent)).toContain("map (x→, y↓;");
      expect(await chat(clients[1])).toContain("MCP private plan");
      expect(await chat(clients[2])).not.toContain("MCP private plan");
      expect(text(await teamMcp.callTool({ name: "chat", arguments: {} }))).toContain("MCP private plan");
      await state(clients[1]);
      expect(await state(clients[1])).toContain("MCP private plan");
      expect(await state(clients[2])).not.toContain("MCP private plan");
      expect(await state(clients[3])).not.toContain("MCP private plan");
    } finally {
      await teamMcp.close();
    }
  });

  it("serves the game over stdio", async () => {
    const { tools } = await mcp.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["act", "chat", "guide", "history", "run", "script", "state"]);
    expect(JSON.parse(text(await mcp.callTool({ name: "history", arguments: {} })))).toEqual({ series: null, games: [] });

    const s = await mcp.callTool({ name: "state", arguments: {} });
    expect(s.isError).toBeFalsy();
    expect(text(s)).toContain("map");
    expect(text(s)).toContain("chat: off");

    expect(text(await mcp.callTool({ name: "script", arguments: { kind: "knight" } }))).toContain("// knight: default");
    const bad = await mcp.callTool({ name: "script", arguments: { kind: "knight", code: "self.hold(" } });
    expect(bad.isError).toBe(true);
  });

  it("serves each caller's own seat over HTTP, never the host's, and no sessions", async () => {
    const room = JSON.parse(await newRoom(client({ server: srv.url }), { json: true, names: ["a", "b"] }));
    const http = mcpHttpServer(srv.url).listen(0, "127.0.0.1");
    await new Promise((resolve) => http.once("listening", resolve));
    const url = new URL(`http://127.0.0.1:${(http.address() as { port: number }).port}/mcp`);
    const connected = async (token?: string) => {
      const c = new Client({ name: "http-test", version: "0" });
      await c.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: token ? { authorization: `Bearer ${token}` } : {} } }));
      return c;
    };
    // A visitor without a token must not play with the one this process holds.
    process.env.CASTELLAN_TOKEN = room.players[0].token;
    const clients: Client[] = [];
    try {
      for (const token of [room.players[0].token, room.players[1].token, undefined]) clients.push(await connected(token));
      const [first, second, visitor] = await Promise.all(clients.map((c) => c.callTool({ name: "state", arguments: {} })));
      expect(text(first)).toContain("you are p1");
      expect(text(second)).toContain("you are p2");
      expect(visitor.isError).toBe(true);
      expect(text(visitor)).toContain("401");
      expect((await clients[2].listTools()).tools).toHaveLength(7);
      expect((await fetch(url)).status).toBe(405);
      expect((await fetch(new URL("/health", url))).status).toBe(200);
      const huge = await fetch(url, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: `"${"x".repeat(200_000)}"` });
      expect(huge.status).toBe(413);
    } finally {
      delete process.env.CASTELLAN_TOKEN;
      await Promise.all(clients.map((c) => c.close()));
      await new Promise((resolve) => http.close(resolve));
    }
  });
});
