import assert from "node:assert/strict";
import { test } from "node:test";

import { touchStory } from "./touch-log.ts";

// Shapes and times from a trial of issue 805, run 53228284031.
const line = (time: string, from: string, words: string) =>
  `2027-01-02 ${time}+0000  localhost ${from}: ${words}`;
const helper = "maestro-driver-iosUITests-Runner[44701]";
const app = "QuestingTest[60266]";
const picker = "ContactsViewService[64037]";
const home = "SpringBoard[22578]";
const tap = (time: string, place: string) => line(time, helper, `(Foundation) Tapping ${place}`);
const done = (time: string) => line(time, helper, "(Foundation) Tapping took 0.3364419937133789");
const dispatch = "(UIKitCore) [com.apple.UIKit:EventDispatch]";
const got = (time: string, from: string) =>
  line(time, from, `${dispatch} Sending UIEvent type: 0; subtype: 0; to window: <UIWindow: 0x1>`);
const acted = (time: string, from: string) =>
  line(time, from, "(UIKitCore) Created Activity ID: 0x46d0a, Description: send gesture actions");
const story = (...lines: string[]) => touchStory(lines.join("\n"));

await test("each tap says where it went, which app got it and how soon (issue 805)", () => {
  assert.deepEqual(
    story(
      tap("01:45:22.364176", "201.0, 269.0"),
      got("01:45:22.374403", app),
      acted("01:45:22.471930", app),
      done("01:45:22.699885"),
      tap("01:45:25.102510", "107.0, 406.0"),
      got("01:45:25.110995", home),
      got("01:45:25.111466", picker),
      got("01:45:25.238098", picker),
      acted("01:45:25.238662", picker),
      done("01:45:25.439948"),
    ),
    [
      "01:45:22.364 a tap at 201.0, 269.0: QuestingTest got it after 0.010 s and acted on it",
      "01:45:25.103 a tap at 107.0, 406.0: ContactsViewService got it after 0.009 s and acted on it",
    ],
  );
});

await test("a tap that never arrived doesn't look like one the app ignored", () => {
  const start = tap("01:45:25.102510", "107.0, 406.0");
  const end = done("01:45:25.439948");
  // iOS saw the touch and acted on it, but no app did.
  assert.deepEqual(
    story(start, got("01:45:25.110995", home), acted("01:45:25.111920", home), end),
    ["01:45:25.103 a tap at 107.0, 406.0: NO APP GOT IT"],
  );
  // A key press isn't a touch.
  const key = got("01:45:25.111466", picker).replace("type: 0", "type: 4");
  assert.deepEqual(story(start, key, end), ["01:45:25.103 a tap at 107.0, 406.0: NO APP GOT IT"]);
  // What another app did is no proof for this one.
  assert.deepEqual(
    story(start, got("01:45:25.111466", picker), acted("01:45:25.111920", app), end),
    [
      "01:45:25.103 a tap at 107.0, 406.0: ContactsViewService got it after 0.009 s and DIDN'T ACT ON IT",
    ],
  );
});

await test("a touch the app got late is shown with its delay, also over midnight", () => {
  assert.deepEqual(
    story(
      tap("23:59:59.900000", "107.0, 406.0"),
      done("00:00:00.200000"),
      got("00:00:01.400000", picker),
      acted("00:00:01.500000", picker),
    ),
    [
      "23:59:59.900 a tap at 107.0, 406.0: ContactsViewService got it after 1.500 s and acted on it",
    ],
  );
});

await test("two apps that both got a tap are both named", () => {
  assert.deepEqual(
    story(
      tap("01:45:25.100000", "107, 406.5"),
      got("01:45:25.110000", app),
      got("01:45:25.111000", picker),
      acted("01:45:25.112000", picker),
      done("01:45:25.400000"),
    ),
    [
      "01:45:25.100 a tap at 107, 406.5: QuestingTest got it after 0.010 s and DIDN'T ACT ON IT, ContactsViewService got it after 0.011 s and acted on it",
    ],
  );
});

await test("a log that stops in the middle of a tap says so, and a log with no taps says nothing", () => {
  assert.deepEqual(story(tap("01:45:25.102510", "107.0, 406.0")), [
    "01:45:25.103 a tap at 107.0, 406.0: NO APP GOT IT: the test helper never said it was done",
  ]);
  // Only the test helper can say so, and only in so many words.
  assert.deepEqual(
    story(
      tap("01:45:25.102510", "107.0, 406.0"),
      line("01:45:25.2", helper, "(Foundation) Tapping soon"),
      line("01:45:25.3", app, "(Foundation) Tapping took 0.3"),
    ),
    ["01:45:25.103 a tap at 107.0, 406.0: NO APP GOT IT: the test helper never said it was done"],
  );
  // Only the test helper taps.
  assert.deepEqual(
    story(line("01:45:25.1", app, "Tapping 1.0, 2.0"), got("01:45:25.2", app), done("01:45:25.3")),
    [],
  );
});

await test("words, codes and odd program names never come out", () => {
  const printed = story(
    tap("01:45:25.102510", "107.0, 406.0"),
    `${got("01:45:25.111466", picker)} Robin 482913`,
    got("01:45:25.112000", "Code 482913[1]"),
    line("01:45:25.113000", helper, "(Foundation) Tapping 482913, 1 for Robin"),
    "Robin 482913",
    done("01:45:25.439948"),
  );
  assert.deepEqual(printed, [
    "01:45:25.103 a tap at 107.0, 406.0: ContactsViewService got it after 0.009 s and DIDN'T ACT ON IT",
  ]);
});
