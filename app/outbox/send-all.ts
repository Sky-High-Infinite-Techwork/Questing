// Sends all that can go now, for the moments when someone or something waits for it.
import type { Outbox } from "./outbox";

const LONGEST_WAIT = 30_000;

/**
 * Comes back when all went through, when nothing more can go without the person, when there is no
 * signal, or after 30 seconds.
 */
export function sendAll(outbox: Outbox): Promise<void> {
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      stopListening();
      resolve();
    };
    const check = () => {
      if (outbox.hasNoSignal() || !canSendMore(outbox)) finish();
    };
    const timer = setTimeout(finish, LONGEST_WAIT);
    const stopListening = outbox.subscribe(check);
    outbox.tryNow();
    check();
  });
}

/** False when what is left needs the person first, or went through. */
export function canSendMore(outbox: Outbox): boolean {
  return outbox.list().some(({ state }) => {
    if (state.at === "held") {
      return !state.first.isRefused && state.first.unchecked !== "needs yes";
    }
    return !["refused", "asking", "needs yes", "sent"].includes(state.at);
  });
}
