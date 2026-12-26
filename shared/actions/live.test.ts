// Checks the rules in the live job contracts.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import { addMaterials, addProof, answerMaterials, askForFix, refuseFix } from "./live.ts";

const questId = randomUUID();
const takenAt = "2027-01-04T19:00:00Z";

test("photo proof needs its file, and a note needs its words", () => {
  const accepts = (proof: object) => addProof.input.safeParse({ questId, proof }).success;
  assert.equal(accepts({ kind: "before_photo", fileId: randomUUID(), takenAt }), true);
  assert.equal(accepts({ kind: "before_photo", takenAt }), false);
  assert.equal(accepts({ kind: "note", note: "Gate fixed.", takenAt }), true);
  assert.equal(accepts({ kind: "note", fileId: randomUUID(), takenAt }), false);
});

test("bought materials need a receipt, and the worker's own do not", () => {
  const item = { name: "Screws", amountCents: 2318, photoFileId: randomUUID() };
  const accepts = (extra: object) =>
    addMaterials.input.safeParse({ questId, item: { ...item, ...extra } }).success;
  assert.equal(accepts({ kind: "receipt", receiptFileId: randomUUID() }), true);
  assert.equal(accepts({ kind: "receipt" }), false);
  assert.equal(accepts({ kind: "own_materials" }), true);
  assert.equal(accepts({ kind: "own_materials", photoFileId: undefined }), false);
});

test("haggling over materials needs a price", () => {
  const accepts = (answer: object) =>
    answerMaterials.input.safeParse({ materialsId: randomUUID(), answer }).success;
  assert.equal(accepts({ kind: "approve" }), true);
  assert.equal(accepts({ kind: "counter", amountCents: 1000 }), true);
  assert.equal(accepts({ kind: "counter" }), false);
});

test("asking for a fix and refusing one both need a note", () => {
  const fix = { questId, reason: "Missed a spot" };
  assert.equal(askForFix.input.safeParse({ ...fix, note: "The back gate." }).success, true);
  assert.equal(askForFix.input.safeParse({ ...fix, note: "" }).success, false);
  const refusal = { questId, photoFileId: null };
  assert.equal(refuseFix.input.safeParse({ ...refusal, note: "It is done." }).success, true);
  assert.equal(refuseFix.input.safeParse({ ...refusal, note: "" }).success, false);
});
