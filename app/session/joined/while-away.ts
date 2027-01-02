// Finds what waits to send when the phone wakes the app and there may be no screens. Only one thing at
// a time may have a person's saved things open, so the screens take over from here when they come.
import type { Outbox } from "../../outbox/outbox";
import type { PeopleStore } from "../../store/people-store";
import { readSaved } from "../phone-store";
import { createJoin, type Join } from "./join";

/** What is open now, for the screens or for a wake-up. */
let current: { readonly join: Join; readonly isForScreens: boolean } | null = null;
let stopWatching = () => {};
const waiters = new Set<() => void>();

function setCurrent(next: typeof current): void {
  stopWatching();
  current = next;
  stopWatching = next?.join.watch(tell) ?? (() => {});
  tell();
}

function tell(): void {
  waiters.forEach((check) => {
    check();
  });
}

/** Call it before the screens open theirs. Gives what to call once they are gone. */
export function takeOver(join: Join): () => void {
  closeForWakeUp();
  setCurrent({ join, isForScreens: true });
  return () => {
    if (current?.join === join) setCurrent(null);
  };
}

/** Whoever it was opened for may be out. What the screens have open stays. */
export function closeForWakeUp(): void {
  if (!current || current.isForScreens) return;
  const { join } = current;
  setCurrent(null);
  join.close();
}

/** For `setUpWakeUps`. Null when nobody is signed in, or only a newer app can send. */
export async function findOutbox(
  people: Pick<PeopleStore, "open" | "lock" | "wipe" | "toldThem">,
  serverUrl: string,
): Promise<Outbox | null> {
  if (!current) {
    const saved = await readSaved();
    // The screens may have come meanwhile.
    if (!hasCurrent() && saved && "session" in saved) {
      const join = createJoin({
        people,
        session: saved.session,
        serverUrl,
        isCurrent: () => current?.join === join,
        onSignInEnded: closeForWakeUp,
      });
      setCurrent({ join, isForScreens: false });
      void join.open();
    }
  }
  return whenOpen();
}

const hasCurrent = () => current !== null;

function whenOpen(): Promise<Outbox | null> {
  return new Promise((resolve, reject) => {
    const check = () => {
      const now = current?.join.look();
      if (now?.at === "opening") return;
      waiters.delete(check);
      if (now?.at === "open") resolve(now.things.outbox);
      else if (now?.at !== "cannot open") resolve(null);
      else {
        closeForWakeUp(); // The next wake-up tries again.
        reject(new Error("What is saved didn't open."));
      }
    };
    waiters.add(check);
    check();
  });
}
