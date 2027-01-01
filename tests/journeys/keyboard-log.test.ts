import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parseAllDocuments } from "yaml";

import { iosTookEveryBox, keyboardStory } from "./keyboard-log.ts";

const line = (time: string, from: string, words: string) =>
  `2026-12-30 ${time}+0000  localhost ${from}: ${words}`;
const app = "QuestingTest[81512]";
const home = "SpringBoard[27189]";
const testApp = "com.skyhighinfinitetechwork.questing.test";
const arbiter = "(KeyboardArbiter) [com.apple.KeyboardArbiter:Handle] RX";
const adds = "(UIKitCore) [com.apple.UIKit:KeyboardUI] Keyboard adds a string";
const inserts = "(UIKitCore) [com.apple.UIKit:KeyboardUI] Keyboard inserts text";
const focus = (from: string, to: string) =>
  `(UIKitCore) [com.apple.UIKit:InputSessionChange] -_teardownExistingDelegate:${from} forSetDelegate:${to} force:NO`;
const phoneBox = "<RCTUITextField: 0x10a>";

/** A time in the log, in seconds since midnight. */
const secondsAt = (time: string) => {
  const [hours, minutes, seconds] = time.split(":").map(Number) as [number, number, number];
  return hours * 3600 + minutes * 60 + seconds;
};

await test("the log of a box that lost its keyboard says who took it, and when (issue 573)", () => {
  // Shapes and times from the run that failed, 52645564904.
  const log = [
    line("01:08:30.100000", app, focus("(nil)", phoneBox)),
    line("01:08:31.120000", home, `${arbiter} ${testApp}(81512) signalKeyboardChanged`),
    line("01:08:31.160000", app, adds),
    line(
      "01:08:36.372767",
      home,
      `(KeyboardArbiter) [<Handle: 0x1; [app<${testApp}((null))>:81512] <<Focus`,
    ),
    ")}; level 5.000000; active YES>] timed out with 1 assertions remaining, disconnecting",
    line("01:08:36.440000", app, inserts),
    line("01:08:36.509000", app, "(UIKitCore) [com.apple.KeyboardArbiter:Client] failedConnection"),
    line(
      "01:08:36.510000",
      app,
      "[com.apple.KeyboardArbiter:Client] handleKeyboardChange: resignFirstResponder",
    ),
    line("01:08:36.520000", app, focus(phoneBox, "(nil)")),
    line("01:08:40.000000", app, "a later line"),
  ].join("\n");
  assert.ok(iosTookEveryBox(log, [secondsAt("01:08:38.026")]));
  assert.deepEqual(keyboardStory(log), [
    "01:08:30.100 a box got focus",
    "01:08:31.120 the keyboard starts to change",
    "01:08:36.373 iOS STOPPED WAITING for the app, which was too busy to finish its keyboard change",
    "01:08:36.440 a letter went in after 5.280 s",
    "01:08:36.509 iOS LOST ITS LINK to the app's keyboard",
    "01:08:36.510 iOS TOOK THE KEYBOARD AWAY. The app didn't ask for that",
    "01:08:36.520 a box lost focus",
  ]);
});

const client = "(UIKitCore) [com.apple.KeyboardArbiter:Client]";
const gained = (time: string) => line(time, app, focus("(nil)", phoneBox));
const lost = (time: string) => line(time, app, focus(phoneBox, "(nil)"));
const linkLost = (time: string) => line(time, app, `${client} failedConnection`);
const taken = (time: string) =>
  line(time, app, `${client} handleKeyboardChange: resignFirstResponder`);
const byIos = (time: string) => [linkLost(time), taken(time), lost(time)];

const later = line("10:00:30.0", app, "a later line");
/** Whether iOS closed each box, going by a log that was saved until after the last one. */
const proven = (log: readonly string[], ...times: string[]) =>
  iosTookEveryBox([...log, later].join("\n"), times.map(secondsAt));

await test("each box that was left needs its own proof that iOS closed it", () => {
  const first = [gained("10:00:01.0"), ...byIos("10:00:08.0")];

  // iOS closed the first box, and the app closed the second.
  const thenTheApp = [...first, gained("10:00:12.0"), lost("10:00:14.0")];
  assert.ok(proven(thenTheApp, "10:00:10.0"));
  assert.ok(!proven(thenTheApp, "10:00:16.0"));
  assert.ok(!proven(thenTheApp, "10:00:10.0", "10:00:16.0"));

  // The app closed the first box, and iOS the second.
  const thenIos = [gained("10:00:01.0"), lost("10:00:08.0"), gained("10:00:12.0")];
  thenIos.push(...byIos("10:00:18.0"));
  assert.ok(!proven(thenIos, "10:00:10.0", "10:00:20.0"));

  // iOS closed both.
  const both = [...first, gained("10:00:12.0"), ...byIos("10:00:18.0")];
  assert.ok(proven(both, "10:00:10.0", "10:00:20.0"));
});

await test("proof that isn't clear counts as no proof", () => {
  const first = [gained("10:00:01.0"), ...byIos("10:00:08.0")];
  const unclear: Readonly<Record<string, readonly [readonly string[], readonly string[]]>> = {
    "no word about the box": [[], ["10:00:10.0"]],
    "the app closed it": [[gained("10:00:01.0"), lost("10:00:08.0")], ["10:00:10.0"]],
    // Three things in the right second, with one of them wrong each time.
    "iOS kept its link": [
      [gained("10:00:07.9"), taken("10:00:08.0"), lost("10:00:08.0")],
      ["10:00:10.0"],
    ],
    "iOS left the keyboard alone": [
      [linkLost("10:00:08.0"), gained("10:00:08.0"), lost("10:00:08.0")],
      ["10:00:10.0"],
    ],
    "no box lost focus": [
      [linkLost("10:00:08.0"), taken("10:00:08.0"), gained("10:00:08.0")],
      ["10:00:10.0"],
    ],
    "iOS only did it later": [first, ["10:00:07.0"]],
    "the box has focus again": [[...first, gained("10:00:09.0")], ["10:00:10.0"]],
    "one loss for two boxes": [first, ["10:00:10.0", "10:00:20.0"]],
    "the app closed it long after": [
      [linkLost("10:00:01.0"), taken("10:00:01.0"), lost("10:00:08.0")],
      ["10:00:10.0"],
    ],
  };
  for (const [why, [log, times]] of Object.entries(unclear)) assert.ok(!proven(log, ...times), why);

  // Its missing end could say that the box got focus again, and that the app closed it.
  assert.ok(!iosTookEveryBox(first.join("\n"), [secondsAt("10:00:10.0")]), "a log cut short");
  assert.ok(!iosTookEveryBox("", [secondsAt("10:00:10.0")]), "an empty log");
  const overMidnight = [...byIos("23:59:59.5"), line("00:00:02.0", app, "a later line")];
  assert.ok(iosTookEveryBox(overMidnight.join("\n"), [secondsAt("00:00:01.0")]), "midnight");
});

await test("other apps, other lines and the same box again say nothing", () => {
  const log = [
    "a line with no time, before any other",
    line("01:08:31.000000", home, `${arbiter} com.apple.other(12) signalKeyboardChanged`),
    line("01:08:31.000000", "Other[12]", focus("(nil)", phoneBox)),
    line("01:08:31.000000", app, focus(phoneBox, phoneBox)),
    line("01:08:31.000000", app, inserts),
    line("01:08:32.000000", app, focus(phoneBox, "<RCTUITextField: 0x20b>")),
    line("01:08:33.000000", home, `${arbiter} ${testApp}(81512) signalKeyboardChangeComplete`),
  ].join("\n");
  assert.deepEqual(keyboardStory(log), [
    "01:08:32.000 focus went from one box to another",
    "01:08:33.000 the keyboard is done changing",
  ]);
});

await test("the log of an Android box that stayed empty says where the letters went (issue 715)", () => {
  // Lines from the run that failed, 53055142936.
  const android = (time: string, from: string, words: string) =>
    `12-31 23:52:${time}  1512  1512 I ${from}: ${words}`;
  const refused = (call: string) =>
    `Session id mismatch header.sessionId: 0 currentSessionId: 1 while calling android.view.inputmethod.RemoteInputConnectionImpl.lambda$${call}`;
  const log = [
    "--------- beginning of main",
    android(
      "44.486",
      "ImeTracker",
      `${testApp}:c2b6a266: onRequestShow at ORIGIN_CLIENT reason SHOW_SOFT_INPUT fromUser false`,
    ),
    android("44.500", "ImeTracker", "com.other.app:c2b6a266: onShown"),
    android("44.665", "AndroidIME", "InputBundleManager.startInput():361 startInput() with kzp[]"),
    android("44.700", "AndroidIME", "another line"),
    android("44.714", "RemoteInputConnectionImpl", refused("requestCursorUpdates$41:1103")),
    android("45.038", "ImeTracker", `${testApp}:25b9a364: onShown`),
    android("49.085", "RemoteInputConnectionImpl", refused("commitText$17:639")),
    android("50.000", "ImeTracker", `${testApp}:25b9a364: onHidden`),
  ];
  const story = [
    "23:52:44.486 a box asks for the keyboard",
    "23:52:44.665 the keyboard starts on a box",
    "23:52:45.038 the keyboard is there",
    "23:52:49.085 Android THREW A LETTER AWAY. The app wrote in the box while the keyboard was starting (issue 715)",
    "23:52:50.000 the keyboard is gone",
  ];
  assert.deepEqual(keyboardStory(log.join("\n")), story);
  assert.deepEqual(keyboardStory(log.join("\r\n")), story);
});

await test("every file of taps types a phone number through type-phone-number.yaml", () => {
  const folder = join(import.meta.dirname, "../../.maestro");
  // Without this the run would never hear that a box was left.
  const types = readFileSync(join(folder, "type-phone-number.yaml"), "utf8");
  assert.match(
    types,
    /notVisible: \$\{NUMBER\}\n +commands:\n +- evalScript: \$\{http\.get\(BOX_LEFT\)\}/,
  );
  for (const file of globSync("**/*.yaml", { cwd: folder })) {
    if (file === "type-phone-number.yaml") continue;
    const typesOne = /inputText: *["']?\$\{(?:PHONE|NOT_MADE_UP|NUMBER)\}/;
    assert.doesNotMatch(readFileSync(join(folder, file), "utf8"), typesOne, file);
  }
});

type Step = string | Readonly<Record<string, unknown>>;

/** Every step that types, with the step after it, also inside steps that hold more steps. */
function typingIn(steps: readonly Step[]): [typed: string, next: Step | undefined][] {
  return steps.flatMap((step, at) => {
    if (typeof step === "string") return [];
    const inside = Object.values(step).flatMap((value) => {
      const { commands } = (value ?? {}) as { commands?: Step[] };
      return commands === undefined ? [] : typingIn(commands);
    });
    return "inputText" in step ? [[String(step["inputText"]), steps[at + 1]], ...inside] : inside;
  });
}

await test("every file of taps waits for what it typed, so a lost letter fails right there (issue 715)", () => {
  const folder = join(import.meta.dirname, "../../.maestro");
  const wordsIn = (file: string) => readFileSync(join(folder, file), "utf8");
  const stepsIn = (file: string): Step[] => {
    const steps: unknown = parseAllDocuments(wordsIn(file)).at(-1)?.toJS();
    return Array.isArray(steps) ? (steps as Step[]) : [];
  };
  let found = 0;
  for (const file of globSync("**/*.{yaml,yml}", { cwd: folder })) {
    if (file === "type-name.yaml") continue;
    const typing = typingIn(stepsIn(file));
    // Any other way to type, or a place this test can't see into, would go unchecked.
    const all = wordsIn(file).match(/^(?! *#).*\b(?:inputText|inputRandom\w*|pasteText)\b/gm) ?? [];
    assert.equal(typing.length, all.length, `${file} types in a way that this test can't check`);
    for (const [typed, next] of typing) {
      found += 1;
      const visible = (next as { extendedWaitUntil?: { visible?: string } } | undefined)
        ?.extendedWaitUntil?.visible;
      // The sixth number of a code sends it, and then the box is gone. Words can't wait like this, because
      // Android's keyboard may offer them above its keys while the box is empty. They go through type-name.yaml.
      const shows = typed === "${CODE}" ? "${THEN}" : typed;
      const isNumber = /^\d+$|^\$\{(?:CODE|NUMBER)\}$/.test(typed);
      assert.ok(isNumber && visible?.startsWith(shows), `${file} types ${typed} without a check`);
    }
  }
  assert.ok(found >= 3, `only ${String(found)} found`);
  // On Android only the box itself counts. On the iPhone, Maestro can't tell which box has the keyboard.
  const inBox = { text: "${NAME}", focused: true };
  const waits = (platform: string, visible: unknown) => ({
    runFlow: { when: { platform }, commands: [{ extendedWaitUntil: { visible, timeout: 20000 } }] },
  });
  assert.deepEqual(stepsIn("type-name.yaml"), [
    { inputText: "${NAME}" },
    waits("Android", inBox),
    waits("iOS", "${NAME}"),
  ]);
});
