// Checks the rules in the pay and rating contracts.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import { emailReceipt, ratePerson, tipWorker } from "./pay.ts";

const questId = randomUUID();
const workerScores = {
  quality_of_work: 5,
  on_time: 4,
  communication: 5,
  professionalism: 5,
  friendliness: 5,
};

function acceptsRating(about: string, scores: object): boolean {
  return ratePerson.input.safeParse({ questId, rating: { about, scores }, words: null }).success;
}

test("a tip must be above zero", () => {
  assert.equal(tipWorker.input.safeParse({ questId, tipCents: 500 }).success, true);
  assert.equal(tipWorker.input.safeParse({ questId, tipCents: 0 }).success, false);
});

test("a rating needs all five scores for the side being rated", () => {
  assert.equal(acceptsRating("worker", workerScores), true);
  const fourScores = Object.fromEntries(Object.entries(workerScores).slice(1));
  assert.equal(acceptsRating("worker", fourScores), false);
  assert.equal(acceptsRating("poster", workerScores), false);
});

test("each score is a whole number from 1 to 5", () => {
  for (const on_time of [0, 6, 4.5]) {
    assert.equal(acceptsRating("worker", { ...workerScores, on_time }), false, String(on_time));
  }
});

test("a receipt only goes to a real email address", () => {
  const paymentId = randomUUID();
  assert.equal(emailReceipt.input.safeParse({ paymentId, email: "a@example.com" }).success, true);
  assert.equal(emailReceipt.input.safeParse({ paymentId, email: "a@" }).success, false);
});
