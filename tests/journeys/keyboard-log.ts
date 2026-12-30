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
  if (after === "(nil)") return "a box lost focus";
  return before === "(nil)" ? "a box got focus" : "focus went from one box to another";
}

/** When each box got and lost focus, how long each letter took to go in, and what the keyboard did. */
export function keyboardStory(log: string): string[] {
  const story: string[] = [];
  let letterCame: number | undefined;
  for (const entry of entriesIn(log)) {
    const { at, clock, from, words } = entry;
    if (from === appName && words.endsWith("Keyboard adds a string")) letterCame = at;
    else if (from === appName && words.endsWith("Keyboard inserts text") && letterCame) {
      story.push(`${clock} a letter went in after ${(at - letterCame).toFixed(3)} s`);
      letterCame = undefined;
    } else {
      const happened = whatHappened(entry);
      if (happened !== undefined) story.push(`${clock} ${happened}`);
    }
  }
  return story;
}

/** Whether iOS itself closed the keyboard, because it had lost its link to an app that was too busy. */
export function iosTookTheKeyboard(story: readonly string[]): boolean {
  return story.some(
    (line, at) => line.endsWith(tookIt) && story[at - 1]?.endsWith(gaveUp) === true,
  );
}
