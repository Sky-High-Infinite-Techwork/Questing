// Sends what it can before someone signs out, because signing out deletes what is on this phone.
import type { Outbox } from "./outbox";
import { sendAll } from "./send-all";

interface LeftBehind {
  /** They never went through. */
  readonly unsent: number;
  /** They were sent, and no final answer came. */
  readonly unsure: number;
}

/** Takes 30 seconds at most. With anything left, ask before you sign out: see `leftBehindWords`. */
export async function sendBeforeSignOut(outbox: Outbox): Promise<LeftBehind> {
  await sendAll(outbox);
  const left = outbox.list().filter(({ state }) => state.at !== "sent");
  const unsure = left.filter(({ mayHaveRun }) => mayHaveRun);
  return { unsent: left.length - unsure.length, unsure: unsure.length };
}
