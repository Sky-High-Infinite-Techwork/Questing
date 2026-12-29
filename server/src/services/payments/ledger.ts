// Where the pretend payments service keeps its holds.
import type { Hold } from "../slots.ts";

export interface Ledger {
  /**
   * Saves what `change` makes of one hold, while nobody else can touch it, and gives that back.
   * `change` gets null for a hold that isn't there, and saves nothing when it gives back null. It also
   * gets the round, which can't end before the hold is saved.
   *
   * - `change` runs at most once for each call, so a ledger never tries it again. If it throws,
   *   nothing is saved and this rejects with the same error.
   * - Rejecting means nothing was saved. Otherwise a failure a test asked for could happen twice.
   *   The one exception is MaybeSaved, for when nobody can say yet.
   * - Every call ends, by itself or at a time limit, because the next payments call waits for it.
   * - `change` must not call payments. That call would wait for this one forever.
   */
  change(
    id: string,
    change: (hold: Hold | null, round: string) => Hold | null,
  ): Promise<Hold | null>;
  /**
   * Runs `work` while the round can't end, so keep it short. The round differs each time the holds
   * were wiped. `work` runs at most once, and not at all if nobody can say which round it is.
   *
   * A ledger around another one must pass this on too. If it gave another round than `change`,
   * every payments call would start over until it gives up.
   */
  duringRound<T>(work: (round: string) => Promise<T>): Promise<T>;
}

/** The change was made, but the ledger can't be reached to say whether it was saved. */
export class MaybeSaved extends Error {
  /** Asks again. Rejects while there is still no way to know. */
  readonly wasSaved: () => Promise<boolean>;
  constructor(wasSaved: () => Promise<boolean>, cause: unknown) {
    super("the ledger can't say whether this was saved", { cause });
    this.wasSaved = wasSaved;
  }
}

/** Forgets everything when the server stops. Only that wipes it, so its round never ends. */
export function createMemoryLedger(): Ledger {
  const holds = new Map<string, Hold>();
  const round = "only";
  return {
    // Nothing waits between the read and the save, so two calls can't mix. What goes in and out is
    // a copy, so a caller can't change a saved hold.
    change: (id, change) =>
      new Promise((resolve) => {
        const saved = holds.get(id);
        const hold = change(saved ? { ...saved } : null, round);
        if (hold) holds.set(id, { ...hold });
        resolve(hold);
      }),
    duringRound: (work) => work(round),
  };
}
