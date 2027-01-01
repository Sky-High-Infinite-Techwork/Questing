// Reads what the keyboard did out of the log the run saves of the simulated phone. The runs are public, so what
// comes out never has a letter that was typed. Most of this is about the iPhone. Android is at the end.
import { appId } from "./phones.ts";

/** One line of the phone's log. A long message goes on over more lines, which have no time of their own. */
const lineStart = /^\d{4}-\d\d-\d\d (\d\d):(\d\d):(\d\d\.\d+)\S*\s+localhost (.+?)\[\d+\]:/;
const focusChange = /_teardownExistingDelegate:(\(nil\)|<[^>]+>) forSetDelegate:(\(nil\)|<[^>]+>)/;

/** The app opens again within one file of taps, so this goes by its name in the log, not its number. */
const appName = "QuestingTest";

interface Entry {
  /** In seconds since midnight. */
  readonly at: number;
  readonly clock: string;
  readonly from: string;
  readonly words: string;
}

function entriesIn(log: string): Entry[] {
  const entries: { at: number; clock: string; from: string; words: string }[] = [];
  for (const line of log.split("\n")) {
    const [start, hours, minutes, seconds, from] = lineStart.exec(line) ?? [];
    if (start !== undefined && from !== undefined) {
      const at = Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
      const clock = `${String(hours)}:${String(minutes)}:${Number(seconds).toFixed(3).padStart(6, "0")}`;
      entries.push({ at, clock, from, words: line });
      continue;
    }
    const last = entries.at(-1);
    if (last) last.words += line;
  }
  return entries;
}

const gaveUp = "iOS LOST ITS LINK to the app's keyboard";
const tookIt = "iOS TOOK THE KEYBOARD AWAY. The app didn't ask for that";
const lostFocus = "a box lost focus";

function whatHappened({ from, words }: Entry): string | undefined {
  if (from === "SpringBoard") {
    if (!words.includes(appId)) return undefined;
    if (words.endsWith("signalKeyboardChanged")) return "the keyboard starts to change";
    if (words.endsWith("signalKeyboardChangeComplete")) return "the keyboard is done changing";
    return /timed out with \d+ assertions? remaining, disconnecting/.test(words)
      ? "iOS STOPPED WAITING for the app, which was too busy to finish its keyboard change"
      : undefined;
  }
  if (from !== appName) return undefined;
  if (words.endsWith("[com.apple.KeyboardArbiter:Client] failedConnection")) return gaveUp;
  if (words.includes("handleKeyboardChange: resignFirstResponder")) return tookIt;
  const [, before, after] = focusChange.exec(words) ?? [];
  if (before === undefined || before === after) return undefined;
  if (after === "(nil)") return lostFocus;
  return before === "(nil)" ? "a box got focus" : "focus went from one box to another";
}

interface Moment {
  readonly at: number;
  readonly clock: string;
  readonly what: string;
}

function momentsIn(log: string): Moment[] {
  const moments: Moment[] = [];
  let letterCame: number | undefined;
  for (const entry of entriesIn(log)) {
    const { at, clock, from, words } = entry;
    if (from === appName && words.endsWith("Keyboard adds a string")) letterCame = at;
    else if (from === appName && words.endsWith("Keyboard inserts text") && letterCame) {
      moments.push({ at, clock, what: `a letter went in after ${(at - letterCame).toFixed(3)} s` });
      letterCame = undefined;
    } else {
      const what = whatHappened(entry);
      if (what !== undefined) moments.push({ at, clock, what });
    }
  }
  return moments;
}

const androidLine = /^\d\d-\d\d (\d\d:\d\d:\d\d\.\d{3}) +\d+ +\d+ [A-Z] ([^:]+?) *: (.*)$/;

function whatAndroidDid(from: string, words: string): string | undefined {
  if (from === "AndroidIME") {
    return words.includes("startInput()") ? "the keyboard starts on a box" : undefined;
  }
  if (from === "RemoteInputConnectionImpl") {
    // The other calls that come this way carry no letter.
    return /^Session id mismatch .*(?:commit|setComposing)Text\b/.test(words)
      ? "Android THREW A LETTER AWAY. The app wrote in the box while the keyboard was starting (issue 715)"
      : undefined;
  }
  if (from !== "ImeTracker" || !words.startsWith(`${appId}:`)) return undefined;
  if (words.includes("onRequestShow at ORIGIN_CLIENT")) return "a box asks for the keyboard";
  if (words.endsWith(": onShown")) return "the keyboard is there";
  return words.endsWith(": onHidden") ? "the keyboard is gone" : undefined;
}

function androidStory(log: string): string[] {
  return log.split(/\r?\n/).flatMap((line) => {
    const [, clock, from, words] = androidLine.exec(line) ?? [];
    if (clock === undefined || from === undefined || words === undefined) return [];
    const what = whatAndroidDid(from, words);
    return what === undefined ? [] : [`${clock} ${what}`];
  });
}

/**
 * On the iPhone: when each box got and lost focus, how long each letter took to go in, and what the keyboard did.
 * On Android: when a box asked for the keyboard, when it came, and each letter that Android threw away.
 */
export const keyboardStory = (log: string): string[] => [
  ...momentsIn(log).map(({ clock, what }) => `${clock} ${what}`),
  ...androidStory(log),
];

const day = 24 * 3600;
/** From one time to a later one, also over midnight. */
const secondsBetween = (from: number, to: number) => (to - from + day) % day;

/**
 * Whether iOS itself closed the keyboard each time the taps found a box left, because it had lost its link to an
 * app that was too busy. Each time needs its own proof: the last thing that box did was lose focus, right after
 * iOS wrote that it took the keyboard. What iOS did to an earlier box says nothing about this one. A log that
 * stops before the taps found the box left proves nothing, because its missing end can say who closed it.
 * `leftAt` has the times in seconds since midnight.
 */
export function iosTookEveryBox(log: string, leftAt: readonly number[]): boolean {
  const logEnds = entriesIn(log).at(-1)?.at;
  const moments = momentsIn(log).filter(
    ({ what }) => what === gaveUp || what === tookIt || what.includes("focus"),
  );
  const losses = leftAt.map((left) => {
    if (logEnds === undefined || secondsBetween(left, logEnds) > day / 2) return undefined;
    // Later things can't have closed this box.
    const before = moments.filter(({ at }) => secondsBetween(at, left) < day / 2);
    const [gave, took, lost] = before.slice(-3);
    const isIos =
      gave?.what === gaveUp &&
      took?.what === tookIt &&
      lost?.what === lostFocus &&
      secondsBetween(gave.at, lost.at) < 1;
    return isIos ? lost : undefined;
  });
  return !losses.includes(undefined) && new Set(losses).size === losses.length;
}
