// Where the pretend payments service keeps its holds.
import type { Hold } from "../slots.ts";

export interface Ledger {
  /**
   * Saves what `change` makes of one hold, while nobody else can touch it, and gives back what is
   * saved now. `change` runs once and gets null for a hold that isn't there. If it throws, nothing
   * is saved and this rejects with the same error.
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
