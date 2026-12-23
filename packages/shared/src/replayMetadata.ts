import type { PublicAgent, ReplayFile } from "./protocol.ts";

/** Reasoning efforts a harness may declare, from none to the most; "none" and "off" turn reasoning off. */
export const EFFORTS = ["none", "off", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"] as const;
export type Effort = (typeof EFFORTS)[number];
const OFF: Effort[] = ["none", "off"];
/** Longest declared text kept in the public catalogue; model IDs and versions are far shorter. */
const DECLARED_MAX = 100;

/** A player with what its harness declared; an older catalogue entry lacks some of it. */
export type ReplayPlayerSummary = ReplayFile["players"][number];

/** Players grouped by team, in seat order; a player without a team is alone. */
export function teamsOf<P extends { team?: number }>(players: readonly P[]): P[][] {
  const teams = new Map<number, P[]>();
  players.forEach((p, i) => teams.set(p.team ?? -1 - i, [...(teams.get(p.team ?? -1 - i) ?? []), p]));
  return [...teams.values()];
}

/** "a & b vs. c & d". */
export function matchupTitle(players: readonly { name: string; team?: number }[]): string {
  return teamsOf(players).map((team) => team.map((p) => p.name).join(" & ")).join(" vs. ");
}

/** How a declared effort reads in the catalogue. */
export function effortText(effort: string | null | undefined): string {
  return !effort ? "Effort not recorded" : OFF.some((off) => off === effort) ? "Reasoning off" : `${effort[0].toUpperCase()}${effort.slice(1)} effort`;
}

/**
 * Each player with its public agent, from the manifest of an original recording or from the published copy's own
 * players. Nothing is guessed from names here; an effort can come from `migrated`.
 */
export function replayPlayerSummaries(replay: Pick<ReplayFile, "players" | "experiment" | "migrated">): (ReplayPlayerSummary & PublicAgent)[] {
  return replay.players.map((player) => {
    const configuration = replay.experiment?.players?.[player.id]?.configuration;
    const effort = declared(configuration?.effort ?? replay.migrated?.effortFromNames?.[player.id] ?? player.effort)?.toLowerCase();
    return {
      id: player.id, name: player.name, side: player.side, team: player.team,
      model: declared(configuration?.model ?? player.model),
      provider: declared(configuration?.provider ?? player.provider),
      effort: EFFORTS.find((known) => known === effort) ?? null,
      harness: declared(configuration?.connector ?? player.harness),
      harnessVersion: declared(configuration?.connectorVersion ?? player.harnessVersion),
    };
  });
}

const declared = (value: unknown) => typeof value === "string" && value.trim() ? value.trim().slice(0, DECLARED_MAX) : null;
