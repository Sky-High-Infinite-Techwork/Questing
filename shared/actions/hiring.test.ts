// Checks the rules in the hiring contracts.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import { applyToQuest, counterOffer, hire, listOffers, startQuest } from "./hiring.ts";

const questId = randomUUID();

test("a worker can apply with or without a note, but not with a blank one", () => {
  assert.equal(applyToQuest.input.safeParse({ questId, note: null }).success, true);
  assert.equal(applyToQuest.input.safeParse({ questId, note: "I have a rake." }).success, true);
  assert.equal(applyToQuest.input.safeParse({ questId, note: " " }).success, false);
});

test("a counter-offer must be above zero", () => {
  const counter = { questId, workerId: randomUUID(), reason: null };
  assert.equal(counterOffer.input.safeParse({ ...counter, amountCents: 1 }).success, true);
  assert.equal(counterOffer.input.safeParse({ ...counter, amountCents: 0 }).success, false);
});

test("a hire always says the price the poster saw", () => {
  const offerId = randomUUID();
  assert.equal(hire.input.safeParse({ offerId, amountCents: 12000 }).success, true);
  assert.equal(hire.input.safeParse({ offerId, amountCents: null }).success, true);
  assert.equal(hire.input.safeParse({ offerId }).success, false);
});

test("offers are sorted by top rated unless the poster picks another way", () => {
  assert.equal(listOffers.input.parse({ questId }).sort, "top_rated");
  assert.equal(listOffers.input.parse({ questId, sort: "closest" }).sort, "closest");
});

test("starting a quest needs to know where the worker is", () => {
  assert.equal(startQuest.input.safeParse({ questId }).success, false);
});

test("an app from before readings can still send a start, but a broken reading is refused", () => {
  const at = { latitude: 42.7, longitude: -111 };
  const reading = { ...at, accuracyMeters: 8, readAt: "2027-01-04T19:00:00Z" };
  assert.deepEqual(startQuest.input.parse({ questId, at }), { questId, at });
  assert.deepEqual(startQuest.input.parse({ questId, at, reading }).reading, reading);
  assert.equal(startQuest.input.safeParse({ questId, at, reading: at }).success, false);
  // With no reading it is left out. Nothing stands in for it.
  assert.equal(startQuest.input.safeParse({ questId, at, reading: null }).success, false);
});

test("a start can say that the reading proved nothing", () => {
  assert.ok(startQuest.failures.includes("location_unclear"));
});
