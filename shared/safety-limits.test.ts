// Checks that a phone that is really there is never refused, and that an old tap always is.
import assert from "node:assert/strict";
import { test } from "node:test";

import { checkInMinutes, safetyAccepting, safetySending } from "./safety-limits.ts";

test("the last try a phone may make always arrives before the tap is too old", () => {
  const { keepTryingMs, giveUpOnOneTryMs } = safetySending;
  const { tapLastsMs, clockDifferenceMs } = safetyAccepting;
  assert.ok(keepTryingMs + giveUpOnOneTryMs + clockDifferenceMs < tapLastsMs);
});

test("a try that the phone still waits for is never called unclear", () => {
  assert.ok(safetySending.giveUpOnOneTryMs < safetyAccepting.clockDifferenceMs);
});

test("every check-in choice is allowed, and the usual one is a choice", () => {
  const { shortest, longest, choices, usual } = checkInMinutes;
  for (const choice of choices) assert.ok(choice >= shortest && choice <= longest);
  assert.ok(choices.includes(usual));
});

test("every time and choice is the one in the safety plan", () => {
  assert.deepEqual(checkInMinutes, { shortest: 5, longest: 240, choices: [15, 30, 60], usual: 30 });
  assert.deepEqual(safetySending, {
    keepTryingMs: 300_000,
    giveUpOnOneTryMs: 20_000,
    askAgainMs: 2000,
    sendPlaceEveryMs: 60_000,
  });
  assert.deepEqual(safetyAccepting, {
    tapLastsMs: 360_000,
    clockDifferenceMs: 30_000,
    lateCheckInMs: 120_000,
  });
});

test("a phone that is still trying asks many times before it gives up", () => {
  const { askAgainMs, giveUpOnOneTryMs, keepTryingMs } = safetySending;
  assert.ok(askAgainMs * 5 <= giveUpOnOneTryMs);
  // Even if every try gets no answer, there is time for several.
  assert.ok(giveUpOnOneTryMs * 5 <= keepTryingMs);
});

test("a check-in on its way when the time runs out still counts as on time", () => {
  const { giveUpOnOneTryMs } = safetySending;
  const { lateCheckInMs, clockDifferenceMs } = safetyAccepting;
  // The phone's clock can be behind, and the first try can get no answer.
  assert.ok(clockDifferenceMs + 2 * giveUpOnOneTryMs < lateCheckInMs);
  // A miss is never called before the next deadline could even start.
  assert.ok(lateCheckInMs < checkInMinutes.shortest * 60_000);
});

test("the contact sees several places between two check-ins, even the closest ones", () => {
  assert.ok(safetySending.sendPlaceEveryMs * 5 <= checkInMinutes.shortest * 60_000);
});
