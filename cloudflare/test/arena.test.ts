import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { readFile, readdir } from "node:fs/promises";
import type { ReplayFile } from "../../packages/shared/src/protocol";
import { rules } from "../../packages/shared/src/rules";
import worker from "../worker";

/** The part of D1 the Worker uses, over SQLite with the real migrations. */
async function database() {
  const db = new DatabaseSync(":memory:"), migrations = new URL("../migrations/", import.meta.url);
  for (const file of (await readdir(migrations)).sort()) db.exec(await readFile(new URL(file, migrations), "utf8"));
  const statement = (sql: string, args: any[] = []) => ({
    bind: (...bound: unknown[]) => statement(sql, bound),
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: () => /^SELECT/.test(sql) ? { results: db.prepare(sql).all(...args) } : (db.prepare(sql).run(...args), { results: [] }),
  });
  return { db, DB: { prepare: (sql: string) => statement(sql), batch: async (all: ReturnType<typeof statement>[]) => {
    db.exec("BEGIN");
    try { const results = all.map((s) => s.run()); db.exec("COMMIT"); return results; }
    catch (error) { db.exec("ROLLBACK"); throw error; }
  } } };
}

const played = (id: string): ReplayFile => ({ format: 1, id, createdAt: "2026-12-23T12:00:00.000Z", ruleset: rules, seed: 1, tickRate: 10,
  players: [{ id: "p1", name: "Ana 🏰", side: 0, team: 0 }, { id: "p2", name: "rush", side: 1, team: 1 }], orders: [], hashes: {}, finalTick: 100,
  outcome: { winner: "p1", winners: ["p1"], reason: "vital_lost", scores: {} },
  experiment: { players: { p1: { configuration: { model: "some-model", effort: "low" } } }, calls: [{ tool: "PRIVATE" }] } as unknown as ReplayFile["experiment"] });

let env: any, db: DatabaseSync, archive: ReplayFile[], passed: Request[];
beforeEach(async () => {
  const d1 = await database();
  db = d1.db; archive = []; passed = [];
  vi.stubGlobal("caches", { default: { match: async () => undefined, put: async () => {} } });
  vi.spyOn(console, "error").mockImplementation(() => {});
  const ARENA = { fetch: async (input: string | Request) => {
    const request = new Request(input), { pathname } = new URL(request.url);
    passed.push(request);
    if (pathname === "/replays") return Response.json(archive.map(({ id }) => ({ id })));
    const replay = archive.find(({ id }) => pathname === `/replays/${id}`);
    return replay ? Response.json(replay) : Response.json({ error: "no such replay" }, { status: 404 });
  } };
  env = { DB: d1.DB, ARENA, ARENA_MCP: ARENA, ARENA_REQUESTS: { limit: async () => ({ success: true }) }, ASSETS: { fetch: async () => new Response("page") } };
});
afterEach(() => { db.close(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const ask = (path: string, init?: RequestInit) => (worker.fetch as any)(new Request(`https://site.example${path}`, init), env, { waitUntil: () => {} }) as Promise<Response>;
const save = () => (worker.scheduled as any)({}, env);

it("passes one match's routes and MCP to the arena with the caller's token, and nothing else", async () => {
  await ask("/arena/state?format=text", { headers: { authorization: "Bearer seat" } });
  await ask("/mcp", { method: "POST", body: "{}", headers: { authorization: "Bearer seat" } });
  expect(passed.map((r) => [r.method, r.url, r.headers.get("authorization")])).toEqual([
    ["GET", "http://arena/state?format=text", "Bearer seat"], ["POST", "http://arena/mcp", "Bearer seat"]]);
  for (const [path, method] of [["/arena/rooms", "GET"], ["/arena/replays", "GET"], ["/arena/series", "POST"], ["/arena/rooms/abc/../../replays", "GET"], ["/arena/act", "DELETE"]]) {
    expect((await ask(path, { method })).status, `${method} ${path}`).not.toBe(200);
  }
  expect(passed).toHaveLength(2);
});

it("says when the arena is offline or the caller asks too much", async () => {
  env.ARENA_REQUESTS.limit = async () => ({ success: false });
  expect((await ask("/arena/state")).status).toBe(429);
  env.ARENA_REQUESTS.limit = async () => ({ success: true });
  env.ARENA.fetch = async () => { throw new Error("unreachable"); };
  expect((await ask("/arena/state")).status).toBe(503);
  expect((await ask("/api/replays/gone")).status).toBe(404);
});

it("opens a finished match by its link at once and after it is stored, and never lists it", async () => {
  archive = [played("m1")];
  const early = await (await ask("/api/replays/m1")).json() as ReplayFile;
  expect(early.players[0].name).toBe("Ana 🏰");
  expect(JSON.stringify(early)).not.toContain("PRIVATE");
  await save();
  await save(); // a repeated run stores nothing twice
  archive = [];
  expect(await (await ask("/api/replays/m1")).json()).toEqual(early);
  expect(await (await ask("/api/replays")).json()).toEqual([]);
  expect(JSON.parse(db.prepare("SELECT summary_json FROM replays WHERE online = 1").get()!.summary_json as string))
    .toMatchObject({ id: "m1", players: [{ model: "some-model", effort: "low" }, {}] });
});

it("stores a long recording in pieces without splitting a character, and goes on past one it cannot read", async () => {
  const long = played("long");
  long.players[0].name = `x${"🏰".repeat(450_000)}`;
  archive = [{ ...played("broken"), hashes: undefined! }, long];
  await save();
  expect(db.prepare("SELECT count(*) AS n FROM replay_chunks WHERE id = 'long'").get()!.n).toBeGreaterThan(2);
  archive = [];
  expect((await (await ask("/api/replays/long")).json() as ReplayFile).players[0].name).toBe(long.players[0].name);
  expect((await ask("/api/replays/broken")).status).toBe(404);
});
