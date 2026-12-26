// Checks the rules in the admin switch and state rule contracts.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import { readStateRule, setProvider, setStateRule } from "./admin.ts";

test("a switch only takes a provider that fits its slot", () => {
  const accepts = (slot: string, provider: string) =>
    setProvider.input.safeParse({ slot, provider }).success;
  assert.equal(accepts("id_check", "veriff"), true);
  assert.equal(accepts("id_check", "checkr"), false);
  assert.equal(accepts("texts", "test"), true);
  assert.equal(accepts("texts", ""), false);
  assert.equal(accepts("payments", "test"), false);
});

test("a state rule is read by quest or by state", () => {
  assert.equal(readStateRule.input.safeParse({ questId: randomUUID() }).success, true);
  assert.equal(readStateRule.input.safeParse({ state: "WY" }).success, true);
  assert.equal(readStateRule.input.safeParse({}).success, false);
});

test("a state is its two capital letters", () => {
  const recordingConsent = "one_party";
  assert.equal(setStateRule.input.safeParse({ state: "WY", recordingConsent }).success, true);
  assert.equal(setStateRule.input.safeParse({ state: "wy", recordingConsent }).success, false);
});
