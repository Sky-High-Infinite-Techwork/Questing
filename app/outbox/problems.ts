// What to say when a button on a waiting thing didn't do what the person asked.
import { words } from "../ui/words";
import type { Outbox } from "./outbox";

type Result = Awaited<ReturnType<Outbox["remove"] | Outbox["retry"]>>;

/** Null when it did. */
export const problems: Record<Result, string | null> = {
  saved: null,
  removed: null,
  "too late": words.alreadySent,
  "no signal": words.needsSignal,
  full: words.phoneFull,
  failed: words.actionFailed,
};
