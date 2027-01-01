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
