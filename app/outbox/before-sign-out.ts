// Sends what it can before someone signs out, because signing out deletes what is on this phone.
import type { Outbox } from "./outbox";
import { sendAll } from "./send-all";

export interface LeftBehind {
  /** They never went through, as far as this phone knows. */
  readonly unsent: number;
  /** They were sent, and no answer came. */
  readonly unsure: number;
}

/** Takes 30 seconds at most. With anything left, ask before you sign out: see `leftBehindWords`. */
export async function sendBeforeSignOut(outbox: Outbox): Promise<LeftBehind> {
  await sendAll(outbox);
  return countLeft(outbox);
}

/** What signing out right now would delete. */
export function countLeft(outbox: Outbox): LeftBehind {
  const left = outbox.list().filter(({ state }) => state.at !== "sent");
  const unsure = left.filter(({ state }) => ["sending", "unsure", "failed"].includes(state.at));
  return { unsent: left.length - unsure.length, unsure: unsure.length };
}
