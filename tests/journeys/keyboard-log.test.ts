import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { boxesLeftAt, iosTookEveryBox, keyboardStory } from "./keyboard-log.ts";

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

/** What Maestro's log says each time the taps found a box already left. */
const leftAt = (...times: string[]) =>
  boxesLeftAt(
    times
      .flatMap((time) => [
        `${time} [ INFO] maestro.cli.runner.CliConsoleListener.onCommandStart: The box was left before the taps left it RUNNING`,
        `${time} [ INFO] maestro.cli.runner.CliConsoleListener.onCommandFinished: The box was left before the taps left it COMPLETED`,
      ])
      .join("\n"),
  );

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
  ].join("\n");
  assert.ok(iosTookEveryBox(log, leftAt("01:08:38.026")));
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

await test("each box that was left needs its own proof that iOS closed it", () => {
  const proven = (log: readonly string[], ...times: string[]) =>
    iosTookEveryBox(log.join("\n"), leftAt(...times));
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
    "no log at all": [[], ["10:00:10.0"]],
    "the app closed it": [[gained("10:00:01.0"), lost("10:00:08.0")], ["10:00:10.0"]],
    "iOS kept its link": [[taken("10:00:08.0"), lost("10:00:08.0")], ["10:00:10.0"]],
    "iOS only did it later": [first, ["10:00:07.0"]],
    "the box has focus again": [[...first, gained("10:00:09.0")], ["10:00:10.0"]],
    "one loss for two boxes": [first, ["10:00:10.0", "10:00:20.0"]],
    "the app closed it long after": [
      [linkLost("10:00:01.0"), taken("10:00:01.0"), lost("10:00:08.0")],
      ["10:00:10.0"],
    ],
    "a line of Maestro's with no time": [first, ["later"]],
  };
  for (const [why, [log, times]] of Object.entries(unclear))
    assert.ok(!iosTookEveryBox(log.join("\n"), leftAt(...times)), why);
  assert.ok(iosTookEveryBox(byIos("23:59:59.5").join("\n"), leftAt("00:00:01.0")), "midnight");
});

await test("a box is counted once, also when Maestro's log misses one of its two lines", () => {
  const label = "[ INFO] The box was left before the taps left it";
  const [start, end] = [`10:00:10.0 ${label} RUNNING`, `10:00:10.4 ${label} COMPLETED`];
  const [nextStart, nextEnd] = [start, end].map((words) => words.replace("10:00:10", "10:00:20"));
  const [first, next] = [36010, 36020];
  const cases: readonly (readonly [readonly (string | undefined)[], readonly number[]])[] = [
    [["10:00:09.0 [ INFO] Another step RUNNING"], []],
    [[start, end], [first]],
    [
      [start, end, nextStart, nextEnd],
      [first, next],
    ],
    [[start], [first]],
    [
      [start, nextStart, nextEnd],
      [first, next],
    ],
    // Nothing says when these boxes were left, so nothing can prove that iOS did it.
    [[end], [NaN]],
    [
      [start, end, nextEnd],
      [first, NaN],
    ],
    [
      [end, nextStart, nextEnd],
      [NaN, next],
    ],
  ];
  for (const [lines, times] of cases) assert.deepEqual(boxesLeftAt(lines.join("\n")), times);

  const byIosTwice = [...byIos("10:00:08.0"), ...byIos("10:00:18.0")].join("\n");
  assert.ok(iosTookEveryBox(byIosTwice, boxesLeftAt([start, end, nextStart].join("\n"))));
  assert.ok(!iosTookEveryBox(byIosTwice, boxesLeftAt([start, end, nextEnd].join("\n"))));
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

await test("every file of taps types a phone number through type-phone-number.yaml", () => {
  const folder = join(import.meta.dirname, "../../.maestro");
  // The run looks for these words in Maestro's log. Changed in one place only, it would never see them.
  const label = "The box was left before the taps left it";
  const types = readFileSync(join(folder, "type-phone-number.yaml"), "utf8");
  assert.ok(types.includes(`label: "${label}"`));
  assert.equal(boxesLeftAt(`10:00:10.0 [ INFO] ${label} RUNNING`).length, 1);
  for (const file of globSync("**/*.yaml", { cwd: folder })) {
    if (file === "type-phone-number.yaml") continue;
    const typesOne = /inputText: *["']?\$\{(?:PHONE|NOT_MADE_UP|NUMBER)\}/;
    assert.doesNotMatch(readFileSync(join(folder, file), "utf8"), typesOne, file);
  }
});
