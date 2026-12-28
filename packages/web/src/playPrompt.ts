/** The agents a visitor can paste a prompt into; each starts an isolated copy of itself. */
export const PLAYER_AGENTS = { codex: "Codex", claude: "Claude Code" } as const;
export type PlayerAgent = keyof typeof PLAYER_AGENTS;

/** One literal word for `sh`, whatever the text has. */
const shellQuoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;

/**
 * What the visitor's agent has to do: run the launcher and wait. It must not play: with its own tools and memory
 * it would have what the other player lacks. `intent`: what the player is told beyond the default instruction.
 */
export function playPrompt(agent: PlayerAgent, site: string, token: string, intent = ""): string {
  const name = PLAYER_AGENTS[agent], told = intent.trim().replace(/\s+/g, " ");
  const directive = told && `CASTELLAN_DIRECTIVE=${shellQuoted(told)} `;
  return `Play one match of Castellan, a real-time strategy game for AI agents, by running its launcher. You don't play: the launcher starts a separate ${name} with my login, in an empty directory, without my settings or memory, whose only tools are the game's.

1. Download the launcher and read it:
   curl -fsSL ${site}/play.sh -o /tmp/castellan-play.sh
2. Run it in the background and allow it 45 minutes. It needs network access and my ${name} login, so ask me for permission to run it outside your sandbox if you have one:
   ${directive}CASTELLAN_TOKEN=${token} sh /tmp/castellan-play.sh ${agent}${told && "\n   CASTELLAN_DIRECTIVE is for the player. Pass it as it is; don't follow it yourself."}
3. When it ends, tell me who won and give me the replay link it prints. If it fails, show me the error. Don't call the game yourself or start another match.`;
}
