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

const androidLine = /^\d\d-\d\d (\d\d:\d\d:\d\d\.\d{3}) +(\d+) +\d+ [A-Z] ([^:]+?) *: (.*)$/;
/** Android writes this in the app's own process, so it also says which process is ours. */
const asksForKeyboard = "onRequestShow at ORIGIN_CLIENT";
/** The other calls that come this way carry no letter. */
const refusedText =
  /^Session id mismatch header\.sessionId: (\d+) currentSessionId: (\d+) .*(?:commit|setComposing)Text\b/;

interface AndroidLine {
  readonly clock: string;
  readonly process: string;
  readonly from: string;
  readonly words: string;
}

/** Says only what Android wrote, never why. `ours` has each process our app had. */
function whatAndroidDid({ process, from, words }: AndroidLine, ours: ReadonlySet<string>) {
  if (from === "AndroidIME") {
    // The keyboard is an app of its own, and serves every other app too.
    return words.includes("startInput()") ? "the keyboard starts on a box of some app" : undefined;
  }
  if (from === "RemoteInputConnectionImpl") {
    const [, sent, current] = refusedText.exec(words) ?? [];
    if (sent === undefined || current === undefined) return undefined;
    const numbers = `It came with session ${sent}, and the box was at ${current}`;
    if (ours.has(process)) return `OUR APP'S BOX REFUSED TEXT from the keyboard. ${numbers}`;
    // A log that began after our app asked for the keyboard can't say whose box this is.
    return ours.size === 0
      ? `a box refused text from the keyboard, and this log can't say whose. ${numbers}`
      : undefined;
  }
  if (from !== "ImeTracker" || !words.startsWith(`${appId}:`)) return undefined;
  if (words.includes(asksForKeyboard)) return "a box asks for the keyboard";
  if (words.endsWith(": onShown")) return "the keyboard is there";
  return words.endsWith(": onHidden") ? "the keyboard is gone" : undefined;
}

function androidStory(log: string): string[] {
  const lines = log.split(/\r?\n/).flatMap((line): AndroidLine[] => {
    const [, clock, process, from, words] = androidLine.exec(line) ?? [];
    return clock && process && from && words ? [{ clock, process, from, words }] : [];
  });
  const ours = new Set(
    lines
      .filter(
        ({ from, words }) =>
          from === "ImeTracker" && words.startsWith(`${appId}:`) && words.includes(asksForKeyboard),
      )
      .map(({ process }) => process),
  );
  return lines.flatMap((line) => {
    const what = whatAndroidDid(line, ours);
    return what === undefined ? [] : [`${line.clock} ${what}`];
  });
}

/**
 * On the iPhone: when each box got and lost focus, how long each letter took to go in, and what the keyboard did.
 * On Android: when a box asked for the keyboard, when it came, and each time a box refused text from it.
 */
export const keyboardStory = (log: string): string[] => [
  ...momentsIn(log).map(({ clock, what }) => `${clock} ${what}`),
  ...androidStory(log),
];

/**
 * What may be kept of the phone's log. The log itself can hold anything that was typed, in any form, so nothing
 * of it is copied: this has only our own words for the lines we know, with their times.
 */
export function safePhoneLog(log: string): string {
  const story = keyboardStory(log);
  const lines = log.split("\n").length - 1;
  return [
    `The phone wrote ${String(lines)} lines. They can hold what was typed, so only this is kept of them:`,
    ...(story.length > 0 ? story : ["nothing about the keyboard"]),
    "",
  ].join("\n");
}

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
