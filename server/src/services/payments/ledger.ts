// Where the pretend payments service keeps its holds.
import type { Hold } from "../slots.ts";

export interface Ledger {
  /**
   * Saves what `change` makes of one hold, while nobody else can touch it, and gives that back.
   * `change` gets null for a hold that isn't there, and saves nothing when it gives back null.
   *
   * - `change` runs at most once for each call, so a ledger never tries it again. If it throws,
   *   nothing is saved and this rejects with the same error.
   * - Rejecting means nothing was saved. Otherwise a failure a test asked for could happen twice.
   * - Every call ends, by itself or at a time limit, because the next payments call waits for it.
   * - `change` must not call payments. That call would wait for this one forever.
   */
  change(id: string, change: (hold: Hold | null) => Hold | null): Promise<Hold | null>;
}

/** Forgets everything when the server stops. */
export function createMemoryLedger(): Ledger {
  const holds = new Map<string, Hold>();
  return {
    // Nothing waits between the read and the save, so two calls can't mix. What goes in and out is
    // a copy, so a caller can't change a saved hold.
    change: (id, change) =>
      new Promise((resolve) => {
        const saved = holds.get(id);
        const hold = change(saved ? { ...saved } : null);
        if (hold) holds.set(id, { ...hold });
        resolve(hold);
      }),
  };
}
