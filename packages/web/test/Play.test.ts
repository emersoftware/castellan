// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Play } from "../src/routes/Play";
import { spectateUrl } from "../src/api";

vi.mock("@tanstack/react-router", () => ({ Link: ({ children }: { children: unknown }) => children }));
vi.mock("../src/components/Hud", () => ({ SoundToggle: () => null }));
vi.mock("../src/audio/sfx", () => ({ sfx: { holdMusic: () => () => {} } }));

let root: Root, host: HTMLDivElement;
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubEnv("VITE_PUBLIC_REPLAYS", "true");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(Play))));
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const choose = async (index: number, value: string) => act(async () => {
  const select = host.querySelectorAll("select")[index];
  select.value = value;
  select.dispatchEvent(new Event("change", { bubbles: true }));
});
const create = async () => {
  await act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
};
const answers = (body: object, status = 200) => {
  const request = vi.fn(async (_url: string, _init: RequestInit) => Response.json(body, { status }));
  vi.stubGlobal("fetch", request);
  return request;
};

it("opens a match on the arena and gives each agent the prompt for its own seat", async () => {
  const request = answers({ id: "r1", watch: "/watch/r1#spectator=host", players: [{ id: "p1", name: "Player 1", token: "token-one" }, { id: "p2", name: "Player 2", token: "token-two" }] });
  await choose(0, "agent");
  await create();
  expect(request.mock.calls[0][0]).toBe("/arena/rooms");
  expect(JSON.parse(request.mock.calls[0][1].body as string)).toEqual({ map: "open", players: [{ name: "Player 1" }, { name: "Player 2" }] });
  const seats = [...host.querySelectorAll(".play-seat")];
  expect(seats).toHaveLength(2);
  expect(seats[0].textContent).toContain(`CASTELLAN_TOKEN=token-one sh /tmp/castellan-play.sh codex`);
  expect(seats[0].textContent).not.toContain("token-two");
  await act(async () => [...seats[1].querySelectorAll("button")].find(b => b.textContent === "Claude Code")!.click());
  expect(seats[1].textContent).toContain(`CASTELLAN_TOKEN=token-two sh /tmp/castellan-play.sh claude`);
  // An intent goes only into its own seat's command, as one literal word for the shell.
  const intend = async (text: string) => act(async () => {
    const field = seats[0].querySelector("textarea")!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  // One the recording could not keep whole gives no prompt instead of a cut one.
  await intend("x".repeat(2001));
  expect(seats[0].querySelector('[role="alert"]')!.textContent).toContain("shorten it to 2000 characters");
  expect(seats[0].textContent).not.toContain("castellan-play.sh");
  await intend("Don't build; $(rm x)\nrush");
  expect(seats[0].textContent).toContain(`CASTELLAN_DIRECTIVE='Don'\\''t build; $(rm x) rush' CASTELLAN_TOKEN=token-one sh /tmp/castellan-play.sh codex`);
  expect(seats[1].textContent).not.toContain("CASTELLAN_DIRECTIVE");
  expect(host.querySelector<HTMLAnchorElement>("a.primary")!.getAttribute("href")).toBe("/watch/r1#spectator=host");
});

it("fills a larger map with free-for-all bots and shows why a match was refused", async () => {
  const request = answers({ error: "the arena is full; try again when a match ends" }, 503);
  await choose(1, "quad"); await choose(0, "eco");
  await create();
  expect(JSON.parse(request.mock.calls[0][1].body as string)).toEqual({ map: "quad", mode: "ffa", players: [{ name: "Player 1" }, { bot: "eco" }, { bot: "eco" }, { bot: "eco" }] });
  expect(host.querySelector('[role="alert"]')!.textContent).toContain("the arena is full");
});

it("watches live matches through the arena on the public site", () => {
  expect(new URL(spectateUrl("r1")).pathname).toBe("/arena/spectate/r1");
});
