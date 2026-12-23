/**
 * The HTTP API: the only contract between the game and its players. Connectors
 * (MCP, CLI, anything else) are thin clients of these routes, grouped by who may call them.
 */
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import websocket from "@fastify/websocket";
import fastifyStatic from "@fastify/static";
import { publishedApi, rules, type Ruleset } from "@castellan/shared";
import { ReplayArchive } from "./archive";
import { serverAnalytics, type AnalyticsOptions } from "./analytics";
import type { HostingLimits } from "./hosting";
import { Rooms } from "./rooms";
import { SeriesStore } from "./series";
import { lobbyRoutes } from "./routes/lobby";
import { playerRoutes } from "./routes/player";
import { publicRoutes } from "./routes/public";
import { spectatorRoutes } from "./routes/spectator";

export interface ServerOptions {
  replayDir: string;
  /** Built web client to serve at `/` (optional). */
  webDir?: string;
  ruleset?: Ruleset;
  tickRate?: number;
  prepMs?: number;
  /** Log each request's method and path. */
  accessLog?: boolean;
  /** Let POST /rooms play another version's stats (experiments only). */
  customStats?: boolean;
  analytics?: AnalyticsOptions;
  /** For a server anyone can reach: how much each visitor may take. */
  limits?: HostingLimits;
}

export async function buildServer(opts: ServerOptions): Promise<FastifyInstance> {
  const ruleset = opts.ruleset ?? rules;
  const rooms = new Rooms(opts.limits);
  const archive = new ReplayArchive(opts.replayDir);
  await mkdir(opts.replayDir, { recursive: true });
  const series = new SeriesStore(join(opts.replayDir, "series"), (room) => rooms.add(room), (replay) => archive.save(replay));
  await series.load();

  // Player/spectator capabilities can be in WebSocket/query URLs. Never log
  // queries, headers or bodies, including when access logging is on.
  const app = Fastify({ logger: opts.accessLog ? { serializers: { req: (req) => ({ method: req.method, url: req.url?.split("?")[0] }) } } : false, bodyLimit: 64 * 1024 });
  await app.register(cors, { origin: true });
  // Spectators only listen.
  await app.register(websocket, { options: { maxPayload: 1024 } });
  const analytics = serverAnalytics(app, opts.analytics);

  await app.register(publicRoutes, { rooms, series, archive });
  await app.register(spectatorRoutes, { rooms });
  await app.register(lobbyRoutes, { rooms, series, archive, analytics, ruleset, tickRate: opts.tickRate, prepMs: opts.prepMs, customStats: opts.customStats });
  await app.register(playerRoutes, { rooms, series, ruleset, tickRate: opts.tickRate });

  if (opts.webDir && existsSync(opts.webDir)) {
    await app.register(fastifyStatic, { root: opts.webDir, wildcard: true });
    app.setNotFoundHandler((req, reply) => (req.method === "GET" && !req.url.startsWith(publishedApi) ? reply.sendFile("index.html") : reply.code(404).send({ error: "not found" })));
  }

  app.addHook("onClose", async () => {
    await series.close();
    await rooms.close();
  });
  return app;
}
