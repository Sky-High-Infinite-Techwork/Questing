// Checks the rules a quest must pass before it is posted or edited.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import type { QuestDetails } from "./posting.ts";
import { addExtraWork, editQuest, postQuest, questDetails } from "./posting.ts";

const shared = {
  title: "Rake the front yard",
  description: "",
  jobType: "Yard work",
  startsAt: "2027-01-04T19:00:00Z",
  endsAt: "2027-01-04T21:00:00Z",
  place: { address: "1 Main St", town: "Afton", state: "WY", latitude: 42.7, longitude: -110.9 },
  hiring: { mode: "apply", counterOffersAllowed: false },
  audience: { kind: "everyone" },
  repeats: null,
  proof: { photos: true, video: false, note: false },
  idVerifiedOnly: true,
  materials: "none",
  workerMaterialsAllowed: false,
  tools: [{ name: "Rake", source: "worker_brings" }],
  dontShowcase: false,
} satisfies Omit<QuestDetails, "kind" | "payCents" | "payUnit">;
const paid = { ...shared, kind: "paid", payCents: 6000, payUnit: "job" };
const help = { ...shared, kind: "help" };

/** The fields a quest is refused for. Empty when it is accepted. */
function refusedFor(quest: unknown): string[] {
  const issues = questDetails.safeParse(quest).error?.issues ?? [];
  return issues.map((issue) => issue.path.join("."));
}

test("a good paid job and a good help request are accepted", () => {
  assert.deepEqual(refusedFor(paid), []);
  assert.deepEqual(refusedFor(help), []);
});

test("a paid job needs pay above zero, and a help request carries none", () => {
  assert.deepEqual(refusedFor({ ...paid, payCents: 0 }), ["payCents"]);
  assert.deepEqual(refusedFor({ ...paid, payCents: undefined }), ["payCents"]);
  assert.equal("payCents" in questDetails.parse({ ...help, payCents: 6000 }), false);
});

test("a quest must end after it starts", () => {
  assert.deepEqual(refusedFor({ ...paid, endsAt: paid.startsAt }), ["endsAt"]);
});

test("a blank title is refused", () => {
  assert.deepEqual(refusedFor({ ...paid, title: "  " }), ["title"]);
});

test("only a paid job can take counter-offers", () => {
  const hiring = { mode: "apply", counterOffersAllowed: true };
  assert.deepEqual(refusedFor({ ...paid, hiring }), []);
  assert.deepEqual(refusedFor({ ...help, hiring }), ["hiring.counterOffersAllowed"]);
});

test("first come works with claiming off, and a claim range must be above zero", () => {
  const firstCome = (claimRangeMinutes: number | null) => ({
    ...paid,
    hiring: { mode: "first_come", claimRangeMinutes },
  });
  assert.deepEqual(refusedFor(firstCome(null)), []);
  assert.deepEqual(refusedFor(firstCome(10)), []);
  assert.deepEqual(refusedFor(firstCome(0)), ["hiring.claimRangeMinutes"]);
});

test("regulars need a repeating job and are each listed once", () => {
  const worker = randomUUID();
  const forRegulars = (workerIds: string[], repeats: string | null) => ({
    ...paid,
    repeats,
    audience: { kind: "regulars", workerIds, responseHours: 12 },
  });
  assert.deepEqual(refusedFor(forRegulars([worker, randomUUID()], "weekly")), []);
  assert.deepEqual(refusedFor(forRegulars([worker], null)), ["repeats"]);
  assert.deepEqual(refusedFor(forRegulars([worker, worker.toUpperCase()], "weekly")), [
    "audience.workerIds",
  ]);
  assert.deepEqual(refusedFor(forRegulars([], "weekly")), ["audience.workerIds"]);
});

test("a tool is listed once, whatever its capital letters", () => {
  const tools = [
    { name: "Rake", source: "worker_brings" },
    { name: "rake", source: "poster_has" },
  ];
  assert.deepEqual(refusedFor({ ...paid, tools }), ["tools"]);
});

test("a post needs its key, and an edit is checked by the same rules", () => {
  assert.equal(postQuest.input.safeParse({ quest: paid }).success, false);
  assert.equal(postQuest.input.safeParse({ postKey: randomUUID(), quest: paid }).success, true);
  const badQuest = { ...paid, payCents: 0 };
  assert.equal(
    editQuest.input.safeParse({ questId: randomUUID(), quest: badQuest }).success,
    false,
  );
});

test("extra work may add no pay, but must say what it is", () => {
  const extra = { questId: randomUUID(), description: "Fix the latch", addedPayCents: 0 };
  assert.equal(addExtraWork.input.safeParse(extra).success, true);
  assert.equal(addExtraWork.input.safeParse({ ...extra, description: "" }).success, false);
});
