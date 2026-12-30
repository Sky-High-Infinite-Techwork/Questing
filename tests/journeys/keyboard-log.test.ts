import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { iosTookTheKeyboard, keyboardStory } from "./keyboard-log.ts";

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
  const story = keyboardStory(log);
  assert.ok(iosTookTheKeyboard(story));
  // A box the app itself closed only has the last line.
  assert.ok(!iosTookTheKeyboard(story.slice(-1)));
  assert.ok(!iosTookTheKeyboard(story.filter((words) => !words.includes("LOST ITS LINK"))));
  assert.deepEqual(story, [
    "01:08:30.100 a box got focus",
    "01:08:31.120 the keyboard starts to change",
    "01:08:36.373 iOS STOPPED WAITING for the app, which was too busy to finish its keyboard change",
    "01:08:36.440 a letter went in after 5.280 s",
    "01:08:36.509 iOS LOST ITS LINK to the app's keyboard",
    "01:08:36.510 iOS TOOK THE KEYBOARD AWAY. The app didn't ask for that",
    "01:08:36.520 a box lost focus",
  ]);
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
  assert.ok(
    readFileSync(join(import.meta.dirname, "phone-journey.ts"), "utf8").includes(
      label + " COMPLETED",
    ),
  );
  for (const file of globSync("**/*.yaml", { cwd: folder })) {
    if (file === "type-phone-number.yaml") continue;
    const typesOne = /inputText: *["']?\$\{(?:PHONE|NOT_MADE_UP|NUMBER)\}/;
    assert.doesNotMatch(readFileSync(join(folder, file), "utf8"), typesOne, file);
  }
});
