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

await test("a time rounds over to the next second, minute, hour and day, and a letter can go in over midnight", () => {
  const clockOf = (time: string) => keyboardStory(line(time, app, focus("(nil)", phoneBox)))[0];
  for (const [time, clock] of [
    ["01:08:30.999400", "01:08:30.999"],
    ["01:08:30.999600", "01:08:31.000"],
    ["01:08:59.999600", "01:09:00.000"],
    ["01:59:59.999600", "02:00:00.000"],
    ["23:59:59.999999", "00:00:00.000"],
  ] as const)
    assert.equal(clockOf(time), `${clock} a box got focus`);
  for (const [came, went] of [
    ["23:59:59.900000", "00:00:00.150000"],
    ["00:00:00.000000", "00:00:00.250000"],
  ] as const)
    assert.deepEqual(keyboardStory([line(came, app, adds), line(went, app, inserts)].join("\n")), [
      `${went.slice(0, 12)} a letter went in after 0.250 s`,
    ]);
});

type Step = string | Readonly<Record<string, unknown>>;

const taps = join(import.meta.dirname, "../../.maestro");
const tapFiles = globSync("**/*.{yaml,yml}", { cwd: taps });
const wordsIn = (file: string) => readFileSync(join(taps, file), "utf8");
const stepsIn = (file: string) => parseAllDocuments(wordsIn(file)).at(-1)?.toJS() as Step[] | null;
const inBox = (text: string) => ({ id: "${BOX}", text });
const brackets = ".${NUMBER.slice(0, 3)}. ${NUMBER.slice(3, 6)}-${NUMBER.slice(6)}";

await test("what is typed is looked for in its own box right away, so a lost letter fails there (issue 715)", () => {
  // Only these three files type. So every other file has their checks. Any other way to type fails here.
  const typing = tapFiles.filter((file) =>
    /^(?! *#).*\b(?:inputText|inputRandom\w*|pasteText)\b/m.test(wordsIn(file)),
  );
  assert.deepEqual(typing.sort(), [
    "accounts/type-code.yaml",
    "type-name.yaml",
    "type-phone-number.yaml",
  ]);
  assert.deepEqual(stepsIn("type-name.yaml"), [
    { inputText: "${NAME}" },
    { extendedWaitUntil: { visible: inBox("${NAME}"), timeout: 20000 } },
  ]);
  assert.deepEqual(stepsIn("type-phone-number.yaml"), [
    { inputText: "${NUMBER}" },
    { extendedWaitUntil: { visible: inBox(`\${NUMBER}|${brackets}`), timeout: 20000 } },
    {
      runFlow: {
        when: { notVisible: inBox("${NUMBER}") },
        // Without the first one, the run would never hear that a box was left.
        commands: [{ evalScript: "${http.get(BOX_LEFT)}" }, { assertVisible: inBox(brackets) }],
      },
    },
  ]);
  // The sixth number sends the code and takes its box away. So the next screen's own words are the check.
  assert.deepEqual(stepsIn("accounts/type-code.yaml")?.slice(-2), [
    { inputText: "${CODE}" },
    { extendedWaitUntil: { visible: "${THEN}", timeout: 60000 } },
  ]);
});

await test("every box that the taps name is in the app, and typed words never count outside their box", () => {
  const screens = join(import.meta.dirname, "../../app");
  const inApp = globSync("{screens,ui}/**/*.tsx", { cwd: screens })
    .filter((file) => !file.endsWith(".test.tsx"))
    .flatMap((file) => [
      ...readFileSync(join(screens, file), "utf8").matchAll(/\btestID="([^"]+)"/g),
    ])
    .map(([, id]) => id);
  const named = new Set<string>();
  /** Each step, also inside steps that hold more steps. */
  const visit = (file: string, value: unknown, name = "") => {
    // Maestro takes a plain text, or a text without an id, from anywhere on the screen.
    const {
      id,
      text = value,
      env,
      file: other,
    } = (typeof value === "object" && value !== null ? value : {}) as {
      id?: unknown;
      text?: unknown;
      env?: { BOX?: unknown };
      file?: unknown;
    };
    const looks = [
      "visible",
      "notVisible",
      "assertVisible",
      "assertNotVisible",
      "element",
    ].includes(name);
    // Signs in front, like in ".*${NAME}.*", change nothing. Words in front make it the app's own sentence.
    const isTyped = typeof text === "string" && /^\W*\w*(?:NAME|PHONE|NUMBER|CODE)\b/.test(text);
    if (looks && isTyped)
      assert.ok(id !== undefined, `${file} looks for ${text} on the whole screen`);
    if (typeof other === "string" && /\btype-(?:name|phone-number)\.yaml$/.test(other))
      assert.equal(typeof env?.BOX, "string", `${file} doesn't say which box it types in`);
    for (const box of [id, env?.BOX])
      if (typeof box === "string" && box !== "${BOX}") {
        assert.ok(inApp.includes(box), `${file} looks at a box that the app doesn't have: ${box}`);
        named.add(box);
      }
    if (typeof value === "object" && value !== null)
      for (const [inside, next] of Object.entries(value)) visit(file, next, inside);
  };
  for (const file of tapFiles) visit(file, stepsIn(file));
  const boxes = [
    "code",
    "contact-name",
    "contact-phone",
    "first-name",
    "last-name",
    "mobile-number",
  ];
  assert.deepEqual([...named].sort(), boxes);
  // Two boxes with one name would make the wrong one count. Each is written once in the app.
  for (const box of boxes) assert.equal(inApp.filter((id) => id === box).length, 1, box);
});
