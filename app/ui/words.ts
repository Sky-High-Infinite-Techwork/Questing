// The words every section says the same way. The section plan for shared-base owns them.

export const words = {
  updating: "Updating.",
  noSignal: "No signal. We’ll try again when you’re back online.",
  updateFailed: "Couldn’t update. Pull down to try again.",
  savedHere: "Saved on this phone.",
  /** Something was saved to send later. */
  queued: "No signal. This is saved and will send when you’re back online.",
  /** An action failed at once, and nothing was saved to send later. */
  actionFailed: "That didn’t go through. Try again.",
  /** For one that waits for the check on words and photos. The server has to let go of it first. */
  notChangedNoSignal: "Not changed. Try again when you have a signal.",
  /** On a button that can't work without a signal, before the tap. */
  needsSignal: "No signal. Connect to do this.",
  waiting: "Waiting to send.",
  sending: "Sending…",
  sendFailed: "That didn’t send. It’s still on this phone. Try again.",
  /** The person tried to take it back, and it was too late. */
  alreadySent: "This already went through.",
  phoneFull: "Your phone is full, so we couldn’t save this. Free up some space and try again.",
  photoUnreadable: "We couldn’t use that photo. Try again, or choose another one.",
  cameraFailed: "The camera didn’t work. Try again, or choose a photo.",
  /** With a button to the phone's settings. */
  cameraOff: "Turn on the camera for Questing to take a photo here.",
  mayHaveSent: "This may have gone through. We’ll check when you’re back online.",
} as const;

const things = (count: number) => `${String(count)} ${count === 1 ? "thing" : "things"}`;

/** While someone who signs out waits for the last ones to go. */
export const sendingFirstWords = (count: number) => `Sending ${things(count)} first…`;

/** What signing out now would delete. Buttons: "Keep me signed in" and "Sign out and delete them". */
export function leftBehindWords({ unsent, unsure }: { unsent: number; unsure: number }): string {
  const lines = [];
  if (unsent > 0) {
    const [have, they] = unsent === 1 ? ["hasn’t", "it’ll"] : ["haven’t", "they’ll"];
    lines.push(`${things(unsent)} ${have} sent. If you sign out now, ${they} be deleted.`);
  }
  if (unsure > 0) lines.push(`${things(unsure)} may have gone through already.`);
  return lines.join(" ");
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** How old saved things are. A phone clock that was set back reads as "just now". */
export function ageWords(savedAt: Date, now: Date): string {
  const age = now.getTime() - savedAt.getTime();
  if (age < MINUTE) return "Updated just now";
  if (age < HOUR) return `Updated ${String(Math.floor(age / MINUTE))} min ago`;
  if (age < DAY) return `Updated ${String(Math.floor(age / HOUR))} h ago`;
  const days = Math.floor(age / DAY);
  return `Updated ${String(days)} ${days === 1 ? "day" : "days"} ago`;
}

/** "Tuesday", or "December 12" once a weekday could mean the wrong week. */
export function sinceWords(since: Date, now: Date): string {
  const isThisWeek = now.getTime() - since.getTime() < 6 * DAY;
  return since.toLocaleDateString(
    "en-US",
    isThisWeek ? { weekday: "long" } : { month: "long", day: "numeric" },
  );
}
