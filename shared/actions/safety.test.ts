// Checks the rules in the safety contracts.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import { reportAccident, sendSilentPanic, startTripShare } from "./safety.ts";

test("silent panic works with no quest and no location", () => {
  assert.equal(sendSilentPanic.input.safeParse({ questId: null, at: null }).success, true);
});

test("an accident report names its quest", () => {
  assert.equal(reportAccident.input.safeParse({ questId: null, at: null }).success, false);
  assert.equal(reportAccident.input.safeParse({ questId: randomUUID(), at: null }).success, true);
});

test("trip share check-ins are between 5 minutes and 4 hours apart", () => {
  const accepts = (checkInMinutes: number) =>
    startTripShare.input.safeParse({ questId: randomUUID(), checkInMinutes }).success;
  assert.deepEqual([4, 5, 15, 240, 241].map(accepts), [false, true, true, true, false]);
});
