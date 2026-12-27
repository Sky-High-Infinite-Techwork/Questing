// Sends what it can before someone signs out, because signing out deletes what is on this phone.
import type { Outbox } from "./outbox";

const LONGEST_WAIT = 30_000;

interface LeftBehind {
  /** They never went through, as far as this phone knows. */
  readonly unsent: number;
  /** They were sent, and no answer came. */
  readonly unsure: number;
}

/**
 * Comes back when all went through, when nothing more can go without the person, when there is no
 * signal, or after 30 seconds. With anything left, ask before you sign out: see `leftBehindWords`.
 */
export function sendBeforeSignOut(outbox: Outbox): Promise<LeftBehind> {
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      stopListening();
      resolve(countLeft(outbox));
    };
    const check = () => {
      if (outbox.hasNoSignal() || !outbox.list().some(({ state }) => goesByItself(state))) finish();
    };
    const timer = setTimeout(finish, LONGEST_WAIT);
    const stopListening = outbox.subscribe(check);
    outbox.tryNow();
    check();
  });
}

type State = ReturnType<Outbox["list"]>[number]["state"];

/** False for one that needs the person first, or went through. */
function goesByItself(state: State): boolean {
  if (state.at === "held") return !state.first.isRefused;
  return !["refused", "asking", "sent"].includes(state.at);
}

function countLeft(outbox: Outbox): LeftBehind {
  const left = outbox.list().filter(({ state }) => state.at !== "sent");
  const unsure = left.filter(({ state }) => ["sending", "unsure", "failed"].includes(state.at));
  return { unsent: left.length - unsure.length, unsure: unsure.length };
}
