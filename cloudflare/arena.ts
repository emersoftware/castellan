/** The arena: a game server and an MCP server on a private host, reached only through this Worker. */
import { hostedArena, hostedMcp, routes } from "../packages/shared/src/http";
import type { ReplayFile } from "../packages/shared/src/protocol";
import { catalogueEntry, publicReplay } from "./entry";

/** Matches kept beside the catalogue. Past this, D1 needs a decision (another store, a retention) before more go in. */
const ONLINE_LIMIT = 1000;
/** Matches saved per run, within one invocation's limits; the next run continues. */
const SAVED_PER_RUN = 10;
/** Characters per stored piece: under D1's 2 MB row even at 4 bytes each. */
const PIECE = 400_000;

/** What the public site passes to its arena, by method: one match's routes. Lists of rooms and replays, and series, stay private. */
const id = "[\\w-]+";
const ARENA_ROUTES: Record<string, RegExp> = Object.fromEntries(Object.entries({
  GET: [`${routes.rooms}/${id}(/scripts)?`, `${routes.spectate}/${id}`, routes.guide, routes.state, routes.history, routes.chat, routes.status, routes.wait, `${routes.scripts}/${id}`],
  POST: [routes.rooms, routes.act, routes.run, routes.chat, routes.agentConfig, routes.agentStatus],
  PUT: [`${routes.scripts}/${id}`],
}).map(([method, paths]) => [method, new RegExp(`^(${paths.join("|")})$`)]));
const isPublic = (method: string, path: string): boolean => Object.hasOwn(ARENA_ROUTES, method) && ARENA_ROUTES[method].test(path);

const refuse = (error: string, status: number) => Response.json({ error }, { status, headers: { "cache-control": "no-store" } });

export const isArenaRequest = (pathname: string) => pathname === hostedMcp || pathname.startsWith(`${hostedArena}/`);

/** Passes a player's or spectator's request to the arena, WebSockets included. */
export async function passToArena(request: Request, env: Env): Promise<Response> {
  const { pathname, search } = new URL(request.url);
  const mcp = pathname === hostedMcp, path = mcp ? pathname : pathname.slice(hostedArena.length);
  if (!mcp && !isPublic(request.method, path)) return refuse("not found", 404);
  const { success } = await env.ARENA_REQUESTS.limit({ key: request.headers.get("cf-connecting-ip") ?? "unknown" });
  if (!success) return refuse("too many requests; wait a minute", 429);
  try {
    return await (mcp ? env.ARENA_MCP : env.ARENA).fetch(new Request(`http://arena${path}${search}`, request));
  } catch {
    console.error(JSON.stringify({ event: "arena_unreachable", mcp }));
    return refuse("the arena is offline; try again in a few minutes", 503);
  }
}

/** A finished match from the arena's own archive, as the site publishes it; undefined when it has none or cannot be reached. */
export async function arenaReplay(env: Env, id: string): Promise<{ payload: string; summary: ReturnType<typeof catalogueEntry> } | undefined> {
  const response = await env.ARENA.fetch(`http://arena${routes.replays}/${id}`).catch(() => undefined);
  if (!response?.ok) return undefined;
  const recorded: ReplayFile = await response.json();
  return { payload: JSON.stringify(publicReplay(recorded)), summary: catalogueEntry(recorded) };
}

/** Copies to D1 the arena's finished matches it lacks, marked online: they open by link and the catalogue leaves them out. */
export async function saveArenaReplays(env: Env): Promise<void> {
  const listed = await env.ARENA.fetch(`http://arena${routes.replays}`);
  if (!listed.ok) throw new Error(`the arena's archive answered ${listed.status}`);
  const { results } = await env.DB.prepare("SELECT id, online FROM replays").all<{ id: string; online: number }>();
  const stored = new Set(results.map((row) => row.id));
  const missing = (await listed.json<{ id: string }[]>()).filter(({ id }) => !stored.has(id));
  const room = ONLINE_LIMIT - results.filter((row) => row.online).length;
  if (missing.length > room) console.error(JSON.stringify({ event: "online_replays_full", limit: ONLINE_LIMIT, waiting: missing.length }));
  for (const { id } of missing.slice(0, Math.min(room, SAVED_PER_RUN))) {
    try { await save(env, id); }
    catch (error) { console.error(JSON.stringify({ event: "online_replay_not_saved", id, message: (error as Error).message })); }
  }
}

async function save(env: Env, id: string) {
  const replay = await arenaReplay(env, id);
  if (!replay) throw new Error("the arena did not return it");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(replay.payload));
  const hash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  // One transaction: a row that already exists refuses the whole batch and keeps its pieces.
  await env.DB.batch([
    env.DB.prepare("INSERT INTO replays(id, saved_at, summary_json, content_hash, online) VALUES(?, ?, ?, ?, 1)")
      .bind(id, replay.summary.savedAt, JSON.stringify(replay.summary), hash),
    ...pieces(replay.payload).map((piece, n) => env.DB.prepare("INSERT INTO replay_chunks(id, n, chunk) VALUES(?, ?, ?)").bind(id, n, piece)),
  ]);
}

function pieces(payload: string): string[] {
  const out: string[] = [];
  for (let from = 0; from < payload.length;) {
    let to = Math.min(from + PIECE, payload.length);
    // Never between the two halves of one character.
    if (/[\uD800-\uDBFF]/.test(payload[to - 1])) to--;
    out.push(payload.slice(from, to));
    from = to;
  }
  return out;
}
