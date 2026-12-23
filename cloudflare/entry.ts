/** A finished match as the public site stores it: for the publishing commands here and for the Worker, which saves the arena's. */
import type { ReplayFile } from "../packages/shared/src/protocol";
import { replayPlayerSummaries, type ReplayPlayerSummary } from "../packages/shared/src/replayMetadata";

export interface CatalogueEntry {
  id: string;
  title?: string;
  createdAt: string;
  savedAt: string;
  players: ReplayPlayerSummary[];
  outcome: ReplayFile["outcome"];
  finalTick: number;
  tickRate: number;
  map?: string;
  rulesVersion?: string;
}

/** The catalogue's summary of a recording, with its editorial title or one made of its players and map. */
export function catalogueEntry(replay: ReplayFile, title?: string): CatalogueEntry {
  return {
    id: replay.id, title: title ?? `${replay.players.map((p) => p.name).join(" vs. ")} — ${replay.ruleset.map.name ?? "Open field"}`,
    // When the match ended: file times move when recordings are copied or rewritten.
    createdAt: replay.createdAt, savedAt: new Date(Date.parse(replay.createdAt) + replay.finalTick * 1000 / replay.tickRate).toISOString(),
    players: replayPlayerSummaries(replay), outcome: replay.outcome,
    finalTick: replay.finalTick, tickRate: replay.tickRate, rulesVersion: replay.ruleset.version, map: replay.ruleset.map.name,
  };
}

/** Select the portable replay fields; never publish room/series checkpoints or player tokens. */
export function publicReplay(value: ReplayFile): ReplayFile {
  if (value.format !== 1 || !/^[a-zA-Z0-9_-]+$/.test(value.id) || !Array.isArray(value.orders)
    || !value.outcome || !value.ruleset || !value.hashes || !Array.isArray(value.players) || value.players.length < 2
    || !Number.isFinite(Date.parse(value.createdAt)) || !Number.isInteger(value.finalTick) || value.finalTick < 0
    || !Number.isFinite(value.tickRate) || value.tickRate <= 0) throw new Error(`Invalid finished replay: ${value.id ?? "unknown"}`);
  return {
    format: 1, id: value.id, createdAt: value.createdAt, ruleset: value.ruleset, seed: value.seed,
    tickRate: value.tickRate, players: value.players.map(({ id, name, side, team }) => ({ id, name, side, team })),
    orders: value.orders, hashes: value.hashes, finalTick: value.finalTick, outcome: value.outcome,
    ...(value.timing ? { timing: value.timing } : {}), ...(value.chat !== undefined ? { chat: value.chat } : {}),
    ...(value.series ? { series: { id: value.series.id, gameNumber: value.series.gameNumber, totalGames: 3 } } : {}),
    // A rewritten recording names the original it came from and which efforts were read from player names.
    ...(value.migrated ? { migrated: value.migrated } : {}),
    // The viewer needs recorded sandbox interruptions to re-simulate the match; nothing else of the manifest is public.
    ...(value.experiment?.operationalFailures?.length ? { experiment: { operationalFailures: value.experiment.operationalFailures } as ReplayFile["experiment"] } : {}),
  };
}
