import type { PlayerId } from "@castellan/shared";
import { CallBudget, type HostingLimits } from "./hosting";
import type { Room } from "./room";

const SWEEP_MS = 10_000;

interface Seat { room: Room; player: PlayerId; budget?: CallBudget }

/** Why a server that limits its rooms does not open another. */
export type RoomRefusal = "server-full" | "client-full";

/** The rooms a server hosts, found by id or by one of their players' tokens. With `limits`, rooms also leave. */
export class Rooms {
  private byId = new Map<string, Room>();
  private seats = new Map<string, Seat>();
  /** The address that opened each room, and the rooms still being created. */
  private openers = new Map<string, string>();
  private creating = new Set<{ client?: string; seats: number }>();
  private sweeper: NodeJS.Timeout | undefined;

  constructor(readonly limits?: HostingLimits) {
    if (limits) this.sweeper = setInterval(() => this.sweep(), SWEEP_MS).unref();
  }

  add(room: Room) {
    this.byId.set(room.id, room);
    for (const p of room.players) this.seats.set(p.token, { room, player: p.id, budget: this.limits && new CallBudget(this.limits.calls) });
  }

  /** Creates and adds a room with `seats` for `client`, unless the limits leave no place for it. */
  async open(client: string, seats: number, create: () => Promise<Room>): Promise<Room | RoomRefusal> {
    if (this.limits) {
      this.sweep();
      const open = [...this.creating, ...this.list().filter((room) => room.state !== "finished").map((room) => ({ client: this.openers.get(room.id), seats: room.players.length }))];
      const taken = (rooms: typeof open) => rooms.reduce((sum, room) => sum + room.seats, 0);
      if (taken(open) + seats > this.limits.openSeats) return "server-full";
      if (taken(open.filter((room) => room.client === client)) + seats > this.limits.openSeatsPerClient) return "client-full";
    }
    const pending = { client, seats };
    this.creating.add(pending);
    try {
      const room = await create();
      this.add(room);
      this.openers.set(room.id, client);
      return room;
    } finally {
      this.creating.delete(pending);
    }
  }

  get(id: string): Room | undefined {
    return this.byId.get(id);
  }

  /** The room and seat a player token opens. */
  seat(token: string): Seat | undefined {
    return this.seats.get(token);
  }

  /** Newest first. */
  list(): Room[] {
    return [...this.byId.values()].reverse();
  }

  async close() {
    clearInterval(this.sweeper);
    await Promise.all([...this.byId.values()].map((room) => room.close()));
  }

  /** Closes the rooms past their limits. Only a server with limits sweeps. */
  sweep(now = Date.now()) {
    const { limits } = this;
    if (!limits) return;
    const finished = this.list().filter((room) => room.state === "finished").slice(limits.finishedRooms);
    const expired = this.list().filter((room) => {
      const age = now - room.createdAt.getTime();
      return room.state === "waiting" ? age > limits.waitingMs : room.state !== "finished" && age > limits.lifetimeMs;
    });
    for (const room of [...finished, ...expired]) {
      this.byId.delete(room.id);
      this.openers.delete(room.id);
      for (const p of room.players) this.seats.delete(p.token);
      void room.close();
    }
  }
}
