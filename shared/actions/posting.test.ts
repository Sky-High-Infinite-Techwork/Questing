// Checks the rules a quest must pass before it is posted or edited.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import type { ActionInput } from "../action.ts";
import {
  addExtraWork,
  editQuest,
  listMyPosts,
  loadMyPost,
  loadQuest,
  postQuest,
  questDetails,
} from "./posting.ts";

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
  materials: "none",
  workerMaterialsAllowed: false,
  tools: [{ name: "Rake", source: "worker_brings" }],
  dontShowcase: false,
} satisfies Omit<ActionInput<typeof postQuest>["quest"], "kind" | "payCents" | "payUnit">;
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

test("an edit can say that a first come quest stays first come", () => {
  assert.ok(editQuest.failures.includes("first_come_stays"));
});

test("extra work may add no pay, but must say what it is", () => {
  const extra = { questId: randomUUID(), description: "Fix the latch", addedPayCents: 0 };
  assert.equal(addExtraWork.input.safeParse(extra).success, true);
  assert.equal(addExtraWork.input.safeParse({ ...extra, description: "" }).success, false);
});

test("a post from an older app needs no background check and comes from no extra work", () => {
  const sent = { postKey: randomUUID(), quest: paid };
  const checked = postQuest.input.parse(sent);
  assert.equal(checked.quest.needsCheck, false);
  assert.equal(checked.fromExtraWorkId, null);
});

test("a post saved by an app that still had the ID-verified switch is taken without it", () => {
  const old = { ...paid, idVerifiedOnly: true };
  assert.deepEqual(refusedFor(old), []);
  assert.equal("idVerifiedOnly" in questDetails.parse(old), false);
});

test("a post keeps its background check and the extra work it came from", () => {
  const fromExtraWorkId = randomUUID();
  const quest = { ...help, needsCheck: true };
  const checked = postQuest.input.parse({ postKey: randomUUID(), quest, fromExtraWorkId });
  assert.equal(checked.quest.needsCheck, true);
  assert.equal(checked.fromExtraWorkId, fromExtraWorkId);
});

test("the list of posts asks for active or finished ones, from the first page or a later one", () => {
  const accepts = (input: unknown) => listMyPosts.input.safeParse(input).success;
  assert.equal(accepts({ show: "active", cursor: null }), true);
  assert.equal(accepts({ show: "finished", cursor: "page-2" }), true);
  assert.equal(accepts({ show: "all", cursor: null }), false);
  assert.equal(accepts({ show: "active", cursor: "" }), false);
});

const myPost = {
  questId: randomUUID(),
  status: "open",
  quest: { ...paid, needsCheck: true },
  picked: [],
  waitingOffers: 0,
  hired: null,
  hiredPay: null,
  extraWork: [],
};

test("a loaded post can be sent straight back as an edit", () => {
  const { questId } = myPost;
  const loaded = loadMyPost.output.parse(myPost);
  const edit = editQuest.input.parse({ questId, quest: loaded.quest });
  assert.deepEqual(edit.quest, { ...paid, needsCheck: true });
});

const reasons = ["expired", "job_passed", "account_closed"];

test("a loaded post keeps why it ended and where the held money is, or leaves both out", () => {
  const load = (ended: object) => loadMyPost.output.safeParse({ ...myPost, ...ended });
  const plain = loadMyPost.output.parse(myPost);
  assert.equal("endedBecause" in plain || "cardBack" in plain, false);
  const kept = [
    { endedBecause: null, cardBack: null },
    ...reasons.map((endedBecause) => ({ endedBecause, cardBack: "done" })),
    { endedBecause: "expired", cardBack: "on_its_way" },
  ];
  for (const ended of kept) assert.deepEqual(load(ended).data, { ...plain, ...ended });
  assert.equal(load({ endedBecause: "bored" }).success, false);
  assert.equal(load({ cardBack: "lost" }).success, false);
});

test("a card in the list keeps why its post ended, or leaves it out", () => {
  const card = {
    questId: randomUUID(),
    kind: "paid",
    status: "canceled",
    title: shared.title,
    jobType: shared.jobType,
    pay: { cents: 6000, unit: "job" },
    startsAt: shared.startsAt,
    endsAt: shared.endsAt,
    town: "Afton",
    hiringMode: "apply",
    repeats: null,
    audience: "everyone",
    publicAt: null,
    pickedFirstName: null,
    waitingOffers: 0,
    hiredFirstName: null,
    hiredPay: null,
  };
  const list = (posts: object[]) => listMyPosts.output.safeParse({ posts, nextCursor: null });
  const posts = [card, ...[null, ...reasons].map((endedBecause) => ({ ...card, endedBecause }))];
  assert.deepEqual(list(posts).data?.posts, posts);
  assert.equal(list([{ ...card, endedBecause: "bored" }]).success, false);
});

test("a quest hides its address and refuses an exact spot in place of the rough one", () => {
  const { place, audience: _audience, ...fields } = shared;
  const seen = {
    ...fields,
    needsCheck: false,
    questId: randomUUID(),
    status: "open",
    kind: "paid",
    pay: { cents: 6000, unit: "job" },
    town: place.town,
    roughSpot: { latitude: 42.73, longitude: -110.93 },
    exactPlace: null,
    posterId: randomUUID(),
    posterFirstName: "Dana",
    posterIdVerified: true,
  };
  assert.deepEqual(loadQuest.output.parse({ ...seen, place }), seen);
  assert.deepEqual(loadQuest.output.parse({ ...seen, exactPlace: place }).exactPlace, place);
  const exact = { ...seen, roughSpot: { latitude: 42.7312, longitude: -110.9345 } };
  assert.equal(loadQuest.output.safeParse(exact).success, false);
});
