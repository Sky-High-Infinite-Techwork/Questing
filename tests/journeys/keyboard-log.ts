// Reads what the keyboard did out of the log Maestro saves of the simulated iPhone. The runs are public,
// so what comes out never has a letter that was typed.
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

/** When each box got and lost focus, how long each letter took to go in, and what the keyboard did. */
export const keyboardStory = (log: string): string[] =>
  momentsIn(log).map(({ clock, what }) => `${clock} ${what}`);

/**
 * When the taps found a number's box already left, in seconds since midnight. These are the times Maestro came
 * by the label in type-phone-number.yaml. Only its saved log says so. What it prints leaves out the steps of a
 * file inside a file. Maestro writes a line when it starts that step and one when it ends it. An end with no
 * start, or a start with no time, gives NaN, which matches nothing: a box was left, but nothing says when.
 */
export function boxesLeftAt(maestroLog: string): number[] {
  const times: number[] = [];
  let hasStarted = false;
  for (const line of maestroLog.split("\n")) {
    if (!line.includes("The box was left before the taps left it")) continue;
    const isStart = /\bRUNNING\s*$/.test(line);
    if (isStart) {
      const [, hours, minutes, seconds] = /^(\d\d):(\d\d):(\d\d\.\d+) /.exec(line) ?? [];
      times.push(Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds));
    } else if (!hasStarted) times.push(NaN);
    hasStarted = isStart;
  }
  return times;
}

const day = 24 * 3600;
/** From one time to a later one, also over midnight. */
const secondsBetween = (from: number, to: number) => (to - from + day) % day;

/**
 * Whether iOS itself closed the keyboard each time the taps found a box left, because it had lost its link to an
 * app that was too busy. Each time needs its own proof: the last thing that box did was lose focus, right after
 * iOS wrote that it took the keyboard. What iOS did to an earlier box says nothing about this one.
 */
export function iosTookEveryBox(log: string, leftAt: readonly number[]): boolean {
  const moments = momentsIn(log).filter(
    ({ what }) => what === gaveUp || what === tookIt || what.includes("focus"),
  );
  const losses = leftAt.map((left) => {
    // The log and Maestro's own have the same clock. Later things can't have closed this box.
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
