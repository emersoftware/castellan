/** What a server open to strangers allows, so no visitor can take it from the others. A private server has no such limits. */
export interface HostingLimits {
  /** Seats, bots included, of unfinished rooms at once: on the whole server and per client address. A match costs by its seats. */
  openSeats: number;
  openSeatsPerClient: number;
  /** Finished rooms kept in memory for their last readers; their replays stay in the archive. */
  finishedRooms: number;
  /** A room whose seats are not all taken closes after this. */
  waitingMs: number;
  /** Any unfinished room closes after this: longer than the wait, the preparation and the longest match together. */
  lifetimeMs: number;
  spectatorsPerRoom: number;
  calls: CallLimits;
}

/** A seat's calls draw on a balance that refills with time. */
export interface CallLimits {
  burst: number;
  perSecond: number;
  /** What each sandbox a call starts adds to its cost: one per `run`, one per script to check. */
  sandboxCost: number;
}

/**
 * Measured on 2026-12-23: a two-player match takes 0.17 cores of the arena's host and about 100 MiB; a six-player
 * one, 0.35 cores, and three of those fall behind the clock on one core. A spectator takes 1.3 Mbps.
 */
export const PUBLIC_LIMITS: HostingLimits = {
  openSeats: 12,
  openSeatsPerClient: 6,
  finishedRooms: 8,
  waitingMs: 15 * 60_000,
  lifetimeMs: 45 * 60_000,
  spectatorsPerRoom: 20,
  calls: { burst: 60, perSecond: 10, sandboxCost: 5 },
};

/** One seat's calls under `CallLimits`. */
export class CallBudget {
  private balance: number;
  private updatedAt: number;
  private lastSandbox: Promise<unknown> = Promise.resolve();

  constructor(private limits: CallLimits, now = Date.now()) {
    this.balance = limits.burst;
    this.updatedAt = now;
  }

  /** Takes one call that starts `sandboxes` sandboxes; false when the seat must slow down. */
  take(sandboxes: number, now = Date.now()): boolean {
    const { burst, perSecond, sandboxCost } = this.limits;
    this.balance = Math.min(burst, this.balance + ((now - this.updatedAt) / 1000) * perSecond);
    this.updatedAt = now;
    const cost = 1 + sandboxes * sandboxCost;
    if (this.balance < cost) return false;
    this.balance -= cost;
    return true;
  }

  /** Runs the seat's sandboxes one after another, so parallel uploads wait instead of failing or piling up in memory. */
  sandbox<T>(work: () => Promise<T>): Promise<T> {
    const result = this.lastSandbox.then(work, work);
    this.lastSandbox = result.catch(() => {});
    return result;
  }
}
