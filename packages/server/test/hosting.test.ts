import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { SPECTATE_CLOSE, rules } from "@castellan/shared";
import { buildServer } from "../src/app";
import { CallBudget, PUBLIC_LIMITS, type HostingLimits } from "../src/hosting";
import { Room } from "../src/room";
import { Rooms } from "../src/rooms";

let app: FastifyInstance;
let dir: string;
const serve = async (limits: Partial<HostingLimits>) => {
  app = await buildServer({ replayDir: dir, ruleset: { ...rules, matchMs: 60_000 }, tickRate: 20, prepMs: 0, limits: { ...PUBLIC_LIMITS, ...limits } });
};
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), "castellan-hosting-")); });
afterEach(async () => { await app?.close(); await rm(dir, { recursive: true, force: true }); });

const open = (body: object = {}, address = "203.0.113.1") =>
  app.inject({ method: "POST", url: "/rooms", headers: { "cf-connecting-ip": address }, payload: body });
const agentAgainstBot = { players: [{ name: "agent" }, { bot: "eco" }] };

it("fixes the clock and keeps bot-only matches out of a public server", async () => {
  await serve({});
  for (const body of [{ tickRate: 1000 }, { prepMs: 3_600_000 }, { botLatencyMs: 1 }]) {
    const refused = await open(body);
    expect(refused.statusCode).toBe(400);
    expect(refused.json().error).toContain(Object.keys(body)[0]);
  }
  expect((await open({ players: [{ bot: "eco" }, { bot: "rush" }] })).statusCode).toBe(400);
  expect((await open(agentAgainstBot)).statusCode).toBe(200);
});

it("refuses rooms past the seats of the server and of one address, also when they are requested together", async () => {
  await serve({ openSeats: 6, openSeatsPerClient: 4 });
  const together = await Promise.all([open(), open(), open()]);
  expect(together.map((r) => r.statusCode).sort()).toEqual([200, 200, 429]);
  expect((await open({ map: "quad" }, "203.0.113.2")).statusCode).toBe(503);
  expect((await open({}, "203.0.113.2")).statusCode).toBe(200);
  expect((await open({}, "203.0.113.3")).statusCode).toBe(503);
});

it("closes a room nobody completes and frees its place; its token stops working", async () => {
  const limits = { ...PUBLIC_LIMITS, openSeats: 2, waitingMs: 60_000 };
  const rooms = new Rooms(limits);
  const create = () => Room.create({ ruleset: rules, players: [{ name: "a" }, { name: "b" }], tickRate: 10, seed: 1, sides: "fixed", prepMs: 0, botLatencyMs: 3000, chat: true, onFinish: vi.fn() });
  try {
    const room = await rooms.open("a", 2, create);
    if (typeof room === "string") throw new Error(room);
    rooms.sweep(Date.now() + 59_000);
    expect(rooms.get(room.id)).toBe(room);
    expect(await rooms.open("b", 2, create)).toBe("server-full");
    rooms.sweep(Date.now() + 61_000);
    expect(rooms.get(room.id)).toBeUndefined();
    expect(rooms.seat(room.players[0].token)).toBeUndefined();
    expect(await rooms.open("b", 2, create)).toBeInstanceOf(Room);
  } finally { await rooms.close(); }
});

it("slows down a seat that calls too much, without touching the other seat", async () => {
  await serve({ calls: { burst: 8, perSecond: 0.001, sandboxCost: 5 } });
  const [a, b] = (await open()).json().players.map((p: { token: string }) => ({ authorization: `Bearer ${p.token}` }));
  const state = (headers: object) => app.inject({ url: "/state", headers: headers as Record<string, string> });
  expect((await app.inject({ method: "POST", url: "/run", headers: a, payload: { code: "return 1" } })).statusCode).toBe(200);
  expect((await state(a)).statusCode).toBe(200);
  expect((await state(a)).statusCode).toBe(200);
  expect((await state(a)).statusCode).toBe(429);
  expect((await state(b)).statusCode).toBe(200);
  // Supervision is not a game call.
  expect((await app.inject({ url: "/status", headers: a })).statusCode).toBe(200);
});

it("runs one seat's sandboxes in turn and refills its calls with time", async () => {
  const budget = new CallBudget({ burst: 10, perSecond: 2, sandboxCost: 4 }, 0);
  const order: string[] = [];
  const work = (name: string, fails = false) => budget.sandbox(async () => {
    order.push(`${name} starts`);
    await new Promise((r) => setTimeout(r, 5));
    order.push(`${name} ends`);
    if (fails) throw new Error(name);
  });
  await Promise.allSettled([work("one", true), work("two")]);
  expect(order).toEqual(["one starts", "one ends", "two starts", "two ends"]);
  expect([budget.take(1, 0), budget.take(1, 0), budget.take(0, 0)]).toEqual([true, true, false]);
  expect([budget.take(1, 2000), budget.take(1, 2500)]).toEqual([false, true]);
});

it("turns away spectators past the room's limit", async () => {
  await serve({ spectatorsPerRoom: 1 });
  await app.listen({ port: 0, host: "127.0.0.1" });
  const { port } = app.server.address() as { port: number };
  const { id, watch } = (await open()).json();
  const url = `ws://127.0.0.1:${port}/spectate/${id}?${watch.split("#")[1]}`;
  const first = new WebSocket(url);
  await new Promise((resolve) => { first.onmessage = resolve; });
  const second = new WebSocket(url);
  const closed = await new Promise<CloseEvent>((resolve) => { second.onclose = resolve; });
  expect(closed.code).toBe(SPECTATE_CLOSE.full);
  first.close();
});
