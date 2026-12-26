// Checks the rules in the report and dispute contracts.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import { addEvidence, decideDispute, reportProblem } from "./disputes.ts";

const disputeId = randomUUID();

test("a report must be about a quest or a person", () => {
  const report = {
    questId: null,
    personId: null,
    reason: "no_show",
    whatHappened: "Nobody came.",
    photoFileId: null,
    wish: null,
  };
  const accepts = (extra: object) => reportProblem.input.safeParse({ ...report, ...extra }).success;
  assert.equal(accepts({}), false);
  assert.equal(accepts({ questId: randomUUID() }), true);
  assert.equal(accepts({ personId: randomUUID() }), true);
  assert.equal(accepts({ questId: randomUUID(), whatHappened: " " }), false);
});

test("evidence is a note, a photo, or both", () => {
  const accepts = (note: string | null, fileId: string | null) =>
    addEvidence.input.safeParse({ disputeId, note, fileId }).success;
  assert.equal(accepts("See the gate.", null), true);
  assert.equal(accepts(null, randomUUID()), true);
  assert.equal(accepts(null, null), false);
});

test("a decision needs both reasons, and a split needs its amount", () => {
  const decision = {
    disputeId,
    decision: { outcome: "pay_worker" },
    strike: "neither",
    strikeReason: "Honest mix-up.",
    decisionReason: "The photos show the work.",
  };
  const accepts = (extra: object) =>
    decideDispute.input.safeParse({ ...decision, ...extra }).success;
  assert.equal(accepts({}), true);
  assert.equal(accepts({ strikeReason: "" }), false);
  assert.equal(accepts({ decisionReason: "" }), false);
  assert.equal(accepts({ decision: { outcome: "split" } }), false);
  assert.equal(accepts({ decision: { outcome: "split", workerCents: 5000 } }), true);
});
