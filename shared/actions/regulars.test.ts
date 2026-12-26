// Checks the rules in the regulars contracts.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import { answerVisit, blockVisitDate, skipVisit } from "./regulars.ts";

const regularId = randomUUID();

test("a pass can carry a note of up to 160 characters", () => {
  const accepts = (note: string | null) =>
    answerVisit.input.safeParse({ visitId: randomUUID(), answer: { choice: "pass", note } })
      .success;
  assert.equal(accepts(null), true);
  assert.equal(accepts("a".repeat(160)), true);
  assert.equal(accepts("a".repeat(161)), false);
});

test("a visit is named by its date alone, and the date must be real", () => {
  const accepts = (date: string) => skipVisit.input.safeParse({ regularId, date }).success;
  assert.equal(accepts("2027-02-28"), true);
  assert.equal(accepts("2027-02-30"), false);
  assert.equal(accepts("2027-02-28T19:00:00Z"), false);
});

test("a blocked date can be taken back without a note", () => {
  const input = { regularId, date: "2027-02-28", change: { choice: "undo" } };
  assert.equal(blockVisitDate.input.safeParse(input).success, true);
});
