import { Fragment, type ReactNode } from "react";
import { effortText, NEUTRAL_OWNER, NEUTRAL_OWNER_NAME, type PublicAgent } from "@castellan/shared";

/** An agent wherever it is named: name and id in its player's colour, "Opus (p1)", so chat mentions of p1 read clearly. */
export function Agent({ id, name, color, effort }: { id: string; name?: string; color?: number; effort?: string | null }) {
  if (id === NEUTRAL_OWNER) return <span className="agent">{agentText(id)}</span>;
  const suffix = effort ? ` ${effort}` : "";
  const label = suffix && name?.toLowerCase().endsWith(suffix.toLowerCase()) ? name.slice(0, -suffix.length) : name;
  return <span className={`agent pc${color ?? 0}`}><b>{label ?? id}</b> <span className="pid">({id})</span>{effort !== undefined && <span className="agent-effort"> · {effortText(effort)}</span>}</span>;
}

/** Several agents joined: "a (p1) & b (p2)". */
export function Agents({ ids, names, colors, sep = " & " }: { ids: string[]; names: Record<string, string>; colors: Record<string, number>; sep?: string }) {
  return <>{ids.map((id, i): ReactNode => <Fragment key={id}>{i > 0 && sep}<Agent id={id} name={names[id]} color={colors[id]} /></Fragment>)}</>;
}

/** Plain text form, for titles and tooltips. */
export const agentText = (id: string, name?: string) => id === NEUTRAL_OWNER ? NEUTRAL_OWNER_NAME : `${name ?? id} (${id})`;

/** How the connectors and providers the keepers declare are called; any other shows as declared. */
const DECLARED_NAMES: Record<string, string> = {
  codex: "Codex", "claude-code": "Claude Code", cursor: "Cursor", opencode: "OpenCode", "deepseek-harness": "DeepSeek Harness", "minimax-code": "MiniMax Code",
  antigravity: "Antigravity", jev: "JEV", mcp: "MCP client", cli: "Castellan CLI",
  "castellan-bot": "Castellan Bot", castellan: "Castellan Bot", "castellan-headless": "Castellan Bot", autonomous: "Autonomous player", "autonomous-headless": "Autonomous player",
  openai: "OpenAI", anthropic: "Anthropic", openrouter: "OpenRouter", google: "Google", "google-vertex": "Google Vertex", "amazon-bedrock": "Amazon Bedrock",
  deepseek: "DeepSeek", minimax: "MiniMax",
};
const declaredName = (value: string) => Object.hasOwn(DECLARED_NAMES, value) ? DECLARED_NAMES[value] : value;

/** Players that run on their own code, without a model, under the names they have recorded. */
const RULES_ONLY = new Set(["castellan-bot", "castellan", "castellan-headless", "autonomous", "autonomous-headless"]);

/**
 * Who played a seat: "claude-opus-5-6 · Low effort · Claude Code 2.1.357 · Anthropic", ending in "inferred" when a
 * replay migration worked some of it out. Null when the recording says nothing of it, or for a scripted bot.
 */
export function agentSetup({ model, provider, effort, harness, harnessVersion }: Partial<PublicAgent>, inferred = false): string | null {
  if (harness && RULES_ONLY.has(harness)) return `Rules only, no model · ${declaredName(harness)}`;
  if (harness === "reference-bot" || !(model || provider || effort || harness)) return null;
  return [model ?? "Model not recorded", effortText(effort), harness && [declaredName(harness), harnessVersion].filter(Boolean).join(" "), provider && declaredName(provider), inferred && "inferred"].filter(Boolean).join(" · ");
}
