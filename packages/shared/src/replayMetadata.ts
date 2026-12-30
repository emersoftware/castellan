import { DIRECTIVE_MAX, type PublicAgent, type ReplayFile } from "./protocol.ts";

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

/** Who serves each harness's model unless it is set up otherwise. */
const PROVIDERS: Record<string, string> = {
  codex: "openai", "claude-code": "anthropic", cursor: "cursor", "deepseek-harness": "deepseek", "minimax-code": "minimax", antigravity: "google", jev: "openrouter",
};

/** The provider a harness uses by default; OpenCode names it in the first part of the model ID. Null when unknown. */
export function defaultProvider(harness: string | null | undefined, model: string | null | undefined): string | null {
  if (harness === "opencode") return model?.includes("/") ? model.split("/")[0] : null;
  return harness && Object.hasOwn(PROVIDERS, harness) ? PROVIDERS[harness] : null;
}

/**
 * Each player with its public agent, from the manifest of an original recording or from the published copy's own
 * players. What neither says comes from the inferences of a replay migration; nothing is guessed from names here.
 */
export function replayPlayerSummaries(replay: Pick<ReplayFile, "players" | "experiment" | "migrated">): (ReplayPlayerSummary & PublicAgent)[] {
  return replay.players.map((player) => {
    const configuration = replay.experiment?.players?.[player.id]?.configuration;
    const inferred = replay.migrated?.inferred?.[player.id];
    const model = declared(configuration?.model ?? player.model ?? inferred?.model);
    const harness = declared(configuration?.connector ?? player.harness ?? inferred?.harness);
    const effort = declared(configuration?.effort ?? player.effort ?? inferred?.effort)?.toLowerCase();
    const directive = declared(configuration?.directive ?? player.directive ?? inferred?.directive, DIRECTIVE_MAX);
    return {
      id: player.id, name: player.name, side: player.side, team: player.team,
      model,
      provider: declared(configuration?.provider ?? player.provider ?? inferred?.provider) ?? defaultProvider(harness, model),
      effort: EFFORTS.find((known) => known === effort) ?? null,
      harness,
      harnessVersion: declared(configuration?.connectorVersion ?? player.harnessVersion ?? inferred?.harnessVersion),
      ...(directive ? { directive } : {}),
    };
  });
}

const declared = (value: unknown, max = DECLARED_MAX) => typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;
