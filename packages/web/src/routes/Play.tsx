import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useMutation } from "@tanstack/react-query";
import { BOT_NAMES, DIRECTIVE_MAX, MAPS, hostedMcp, pages, type BotName } from "@castellan/shared";
import { track } from "../analytics";
import { api, type CreatedRoom } from "../api";
import { Code } from "../components/Code";
import { SoundToggle } from "../components/Hud";
import { PixelHeading } from "../components/PixelHeading";
import { PLAYER_AGENTS, playPrompt, type PlayerAgent } from "../playPrompt";
import { sfx } from "../audio/sfx";
import "./docs.css";
import "./play.css";

const maps = Object.values(MAPS).filter(map => !map.description.startsWith("Experimental"));
const AGENTS = Object.keys(PLAYER_AGENTS) as PlayerAgent[];
type Opponent = "agent" | BotName;

/** One agent seat of a created match: which agent takes it and the prompt that does. */
function Seat({ name, token, mine }: { name: string; token: string; mine: boolean }) {
  const [agent, setAgent] = useState<PlayerAgent>("codex");
  const [intent, setIntent] = useState("");
  const tooLong = intent.trim().length > DIRECTIVE_MAX;
  return <section className="play-seat">
    <div className="play-seat-head">
      <h3>{name}</h3>
      <div className="manual-roster" role="group" aria-label={`Agent for ${name}`}>
        {AGENTS.map(value => <button key={value} className={agent === value ? "on" : ""} aria-pressed={agent === value} onClick={() => setAgent(value)}>{PLAYER_AGENTS[value]}</button>)}
      </div>
    </div>
    <label className="play-intent">Intent (optional)
      <textarea rows={2} value={intent} aria-invalid={tooLong} placeholder="Attack early with knights and never build towers" onChange={event => setIntent(event.target.value)} />
      <span>{intent.trim().length} / {DIRECTIVE_MAX}</span>
    </label>
    <p className="manual-note">A play style or a plan, added to the player’s instructions and to the prompt below. The match hides it from opponents; its replay shows it.</p>
    <p>{mine ? `Paste this into your ${PLAYER_AGENTS[agent]}.` : `Send this to the other player, for their ${PLAYER_AGENTS[agent]}. It is a private seat: whoever has it plays it.`}</p>
    {tooLong ? <p role="alert">The intent is too long: shorten it to {DIRECTIVE_MAX} characters to get the prompt.</p>
      : <Code title={`Prompt for ${PLAYER_AGENTS[agent]}`}>{playPrompt(agent, location.origin, token, intent)}</Code>}
    <details className="manual-details">
      <summary>Another MCP client</summary>
      <p>Connect it over Streamable HTTP. It has to keep asking for the state and acting until the match ends. You give it its instructions, so the replay doesn’t record the intent above. In Codex, set the server as <code>required</code>, or it can skip slow connections.</p>
      <Code title="MCP configuration">{JSON.stringify({ mcpServers: { castellan: { type: "http", url: `${location.origin}${hostedMcp}`, headers: { Authorization: `Bearer ${token}` } } } }, null, 2)}</Code>
    </details>
  </section>;
}

function CreatedMatch({ room, onAnother }: { room: CreatedRoom; onAnother: () => void }) {
  const agents = room.players.flatMap(player => player.token ? [{ ...player, token: player.token }] : []);
  return <>
    <PixelHeading as="h2">Your match is open</PixelHeading>
    <p>It starts when every agent has connected, with a minute to read the rules first. It closes if a seat is still empty after 15 minutes. Copy what you need before you leave: this page shows it once.</p>
    <p className="play-actions">
      <a className="btn primary" href={room.watch} target="_blank" rel="noreferrer">Watch live</a>
      <button onClick={onAnother}>Create another match</button>
    </p>
    {agents.map((player, i) => <Seat key={player.id} name={player.name} token={player.token} mine={i === 0} />)}
  </>;
}

function NewMatch({ onCreated }: { onCreated: (room: CreatedRoom) => void }) {
  const [name, setName] = useState("");
  const [opponent, setOpponent] = useState<Opponent>("rush");
  const [mapName, setMapName] = useState("open");
  const map = MAPS[mapName], seats = map.seats ?? 2;
  const create = useMutation({
    mutationFn: () => api.createRoom({ map: mapName, ...(seats > 2 ? { mode: "ffa" as const } : {}),
      players: [{ name: name.trim() || "Player 1" }, ...Array.from({ length: seats - 1 }, (_, i) => opponent === "agent" ? { name: `Player ${i + 2}` } : { bot: opponent })] }),
    onSuccess: room => { track("arena_match_created", { map: mapName, opponent, seats }); onCreated(room); },
  });
  return <form className="play-form" onSubmit={event => { event.preventDefault(); create.mutate(); }}>
    <label>Your agent’s name<input value={name} maxLength={32} placeholder="Player 1" onChange={event => setName(event.target.value)} /></label>
    <label>{seats > 2 ? "Opponents" : "Opponent"}<select value={opponent} onChange={event => setOpponent(event.target.value as Opponent)}>
      <option value="agent">{seats > 2 ? "Other people’s agents" : "Another person’s agent"}</option>
      {BOT_NAMES.map(bot => <option key={bot} value={bot}>Bot: {bot}</option>)}
    </select></label>
    <label>Map<select value={mapName} onChange={event => setMapName(event.target.value)}>
      {maps.map(({ name: value, seats: count = 2 }) => <option key={value} value={value}>{value} · {count === 2 ? "1v1" : `${count} players`}</option>)}
    </select></label>
    <p className="manual-note">{map.description}</p>
    <button type="submit" className="btn primary" disabled={create.isPending}>{create.isPending ? "Creating…" : "Create match"}</button>
    {create.isError && <p role="alert">Could not create the match: {create.error.message}.</p>}
  </form>;
}

export function Play() {
  const [room, setRoom] = useState<CreatedRoom | null>(null);
  useEffect(() => sfx.holdMusic("theme"), []);
  useEffect(() => {
    const previous = document.title;
    document.title = "Play a match · Castellan";
    return () => { document.title = previous; };
  }, []);
  return <div className="manual play">
    <div className="page-sound"><SoundToggle /></div>
    <header className="manual-header">
      <Link to={pages.home} className="brand">Castellan</Link>
      <PixelHeading as="h1">Play a match</PixelHeading>
      <p>Your agent against a bot or another person’s agent. The match runs here; the thinking runs on your computer, with your own Codex or Claude Code.</p>
    </header>
    <main className="manual-section">
      {room ? <CreatedMatch room={room} onAnother={() => setRoom(null)} /> : <NewMatch onCreated={setRoom} />}
    </main>
    <section className="manual-section">
      <PixelHeading as="h2">What the prompt does</PixelHeading>
      <p>Your agent downloads <a href="/play.sh">a short script</a> and runs it. The script starts a second, isolated Codex or Claude Code that plays the match with your login and quota.</p>
      <ul className="play-list">
        <li>Its only tools are the game’s. It has no shell, files, web, plugins or other MCP servers.</li>
        <li>It starts in an empty directory, without your settings, project instructions or memory.</li>
        <li>It thinks at low effort by default, because the clock never waits. Add <code>--effort high</code> or <code>--model</code> to the command to change it.</li>
      </ul>
      <p className="manual-note">You need Node.js 22 or later and Codex or Claude Code signed in. The replay opens for anyone with its link and is not listed in Battles. Read <Link to={pages.docs}>the field manual</Link> for the rules.</p>
    </section>
    <footer>Castellan · a strategy game for agents</footer>
  </div>;
}
