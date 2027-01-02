// Runs the real migrations on an in-memory Postgres, then checks the rules the database enforces.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { after, before, test } from "node:test";

import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { endedBecause } from "@questing/shared/choices";

import { connectDatabase } from "./client.ts";
import type { Prisma } from "./generated/client.ts";

const migrations = new URL("./migrations/", import.meta.url);
const noon = new Date("2027-01-04T19:00:00Z");
const two = new Date("2027-01-04T21:00:00Z");

let postgres: PGlite;
let server: PGLiteSocketServer;
let db: ReturnType<typeof connectDatabase>;

before(async () => {
  postgres = await PGlite.create();
  for (const name of migrationNames()) await runMigration(postgres, name);
  server = new PGLiteSocketServer({ db: postgres, port: 0, host: "127.0.0.1", maxConnections: 10 });
  await server.start();
  db = connectDatabase(`postgresql://postgres@${server.getServerConn()}/postgres`);
});

/** Oldest first, the order Prisma runs them in. */
function migrationNames(): string[] {
  const folders = readdirSync(migrations, { withFileTypes: true }).filter((entry) =>
    entry.isDirectory(),
  );
  return folders.map(({ name }) => name).sort((a, b) => a.localeCompare(b));
}

async function runMigration(database: PGlite, name: string) {
  await database.exec(readFileSync(new URL(`${name}/migration.sql`, migrations), "utf8"));
}

after(async () => {
  await db.$disconnect();
  await server.stop();
  await postgres.close();
});

async function addPerson(): Promise<string> {
  const { id } = await db.account.create({
    data: { profile: { create: { firstName: "Test", lastName: "Person", phone: randomUUID() } } },
  });
  return id;
}

function questBy(posterId: string): Prisma.QuestUncheckedCreateInput {
  return {
    posterId,
    postKey: randomUUID(),
    kind: "paid",
    title: "Mow the lawn",
    jobType: "yard-work",
    payCents: 4000,
    payUnit: "job",
    startsAt: noon,
    endsAt: two,
    place: "1 Test Street",
    town: "Afton",
    state: "WY",
    latitude: 42.7,
    longitude: -110.9,
    hiringMode: "apply",
  };
}

async function addQuest(changes: Partial<Prisma.QuestUncheckedCreateInput> = {}) {
  const posterId = changes.posterId ?? (await addPerson());
  return db.quest.create({ data: { ...questBy(posterId), ...changes } });
}

test("a new paid quest is open, with its money and times unchanged", async () => {
  const { id } = await addQuest();
  const saved = await db.quest.findUniqueOrThrow({ where: { id } });
  assert.equal(saved.status, "open");
  assert.equal(saved.payCents, 4000);
  assert.deepEqual(saved.startsAt, noon);
});

test("a new quest counts its head start from now", async () => {
  const { id } = await addQuest();
  const { createdAt, headStartFrom } = await db.quest.findUniqueOrThrow({ where: { id } });
  assert.deepEqual(headStartFrom, createdAt);
});

test("a new quest stays up for 30 days, and has no reason for ending", async () => {
  const { id } = await addQuest();
  const { createdAt, expiresAt, endedBecause } = await db.quest.findUniqueOrThrow({
    where: { id },
  });
  // The app's clock sets one time and the database's the other, so they can be a moment apart.
  const staysUpMs = expiresAt.getTime() - createdAt.getTime();
  assert.ok(Math.abs(staysUpMs - 30 * 24 * 60 * 60_000) < 1000, `${String(staysUpMs)} ms`);
  assert.equal(endedBecause, null);
});

test("every quest has an end, found by an index, and the same reasons as the contract", async () => {
  const { id } = await addQuest();
  const noEnd = db.$executeRaw`UPDATE "Quest" SET "expiresAt" = NULL WHERE "id" = ${id}::uuid`;
  await assert.rejects(noEnd, /not-null constraint/);
  const indexes = await postgres.query(
    `SELECT indexdef FROM pg_indexes WHERE indexname = 'Quest_status_expiresAt_idx'`,
  );
  assert.deepEqual(indexes.rows, [
    {
      indexdef:
        'CREATE INDEX "Quest_status_expiresAt_idx" ON public."Quest" USING btree (status, "expiresAt")',
    },
  ]);
  const reasons = await postgres.query(
    `SELECT unnest(enum_range(NULL::"EndedBecause"))::text AS reason`,
  );
  assert.deepEqual(
    reasons.rows,
    endedBecause.options.map((reason) => ({ reason })),
  );
});

test("a quest from before the head start and 30 day columns counts from when it was posted", async () => {
  const older = await PGlite.create();
  try {
    const names = migrationNames();
    const adds = names.findIndex((name) => name.endsWith("_head_start_from"));
    for (const name of names.slice(0, adds)) await runMigration(older, name);
    await older.exec(`
      INSERT INTO "Account" ("id") VALUES ('00000000-0000-4000-8000-000000000001');
      INSERT INTO "Quest" ("id", "posterId", "postKey", "kind", "title", "jobType", "startsAt",
        "endsAt", "place", "town", "state", "latitude", "longitude", "hiringMode", "createdAt")
      VALUES ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000001',
        '00000000-0000-4000-8000-000000000003', 'help', 'Rake', 'Yard work', '2027-01-04T19:00Z',
        '2027-01-04T21:00Z', '1 Main St', 'Afton', 'WY', 42.7, -110.9, 'apply', '2026-12-01T15:00Z');
    `);
    for (const name of names.slice(adds)) await runMigration(older, name);
    const { rows } = await older.query('SELECT "headStartFrom", "expiresAt" FROM "Quest"');
    assert.deepEqual(rows, [
      {
        headStartFrom: new Date("2026-12-01T15:00:00Z"),
        expiresAt: new Date("2026-12-31T15:00:00Z"),
      },
    ]);
  } finally {
    await older.close();
  }
});

test("many sessions can have no end key, and no two can share one", async () => {
  const accountId = await addPerson();
  const signIn = (changes: { endKeyHash?: string } = {}) =>
    db.session.create({ data: { accountId, tokenHash: randomUUID(), ...changes } });
  assert.equal((await signIn()).endKeyHash, null);
  await signIn();
  await signIn({ endKeyHash: "hash" });
  await assert.rejects(signIn({ endKeyHash: "hash" }), { code: "P2002" });
});

test("a code for a new number belongs to its account, and goes with it", async () => {
  const { id: accountId } = await db.account.create({ data: {} });
  const phone = randomUUID();
  const code = { phone, codeHash: "hash", expiresAt: two };
  await db.loginCode.create({ data: { ...code, accountId } });
  await db.loginCode.create({ data: code });
  await db.account.delete({ where: { id: accountId } });
  // The code for logging in stays. The other one never turns into one.
  assert.equal(await db.loginCode.count({ where: { phone } }), 1);
});

test("one email waits at a time, next to any that were confirmed or replaced", async () => {
  const accountId = await addPerson();
  const link = (changes: Partial<Prisma.EmailLinkUncheckedCreateInput> = {}) =>
    db.emailLink.create({
      data: {
        accountId,
        address: "rowan@example.com",
        tokenHash: randomUUID(),
        expiresAt: two,
        ...changes,
      },
    });
  await link({ confirmedAt: noon });
  await link({ endedAt: noon });
  const waiting = await link();
  await assert.rejects(link(), { code: "P2002" });
  await db.emailLink.update({ where: { id: waiting.id }, data: { endedAt: noon } });
  await link();
  await link({ accountId: await addPerson() });
  await assert.rejects(link({ endedAt: noon, tokenHash: waiting.tokenHash }), { code: "P2002" });
});

test("an account can't go while a waiting email or an old number would be forgotten", async () => {
  const withEmail = await db.account.create({ data: {} });
  await db.emailLink.create({
    data: {
      accountId: withEmail.id,
      address: "rowan@example.com",
      tokenHash: randomUUID(),
      expiresAt: two,
    },
  });
  const withNumber = await db.account.create({ data: {} });
  await db.numberChange.create({ data: { accountId: withNumber.id, oldPhone: "+13075550100" } });
  for (const { id } of [withEmail, withNumber]) {
    await assert.rejects(db.account.delete({ where: { id } }), { code: "P2003" });
  }
});

test("a help request has no pay", async () => {
  const { id } = await addQuest({ kind: "help", payCents: null, payUnit: null });
  assert.ok(id);
  await assert.rejects(addQuest({ kind: "help" }), /Quest_pay_matches_kind/);
});

test("a paid quest needs pay above zero and a unit", async () => {
  await assert.rejects(addQuest({ payCents: 0 }), /Quest_pay_matches_kind/);
  await assert.rejects(addQuest({ payCents: null }), /Quest_pay_matches_kind/);
  await assert.rejects(addQuest({ payUnit: null }), /Quest_pay_matches_kind/);
});

test("a quest ends after it starts", async () => {
  await assert.rejects(addQuest({ endsAt: noon }), /Quest_ends_after_start/);
});

test("sending the same post twice makes one quest", async () => {
  const quest = await addQuest();
  const again = addQuest({ posterId: quest.posterId, postKey: quest.postKey });
  await assert.rejects(again, { code: "P2002" });
});

test("claiming is only for first-come quests with a range", async () => {
  await addQuest({ hiringMode: "first_come", claimingAllowed: true, claimRangeMinutes: 10 });
  const noRange = addQuest({ hiringMode: "first_come", claimingAllowed: true });
  await assert.rejects(noRange, /Quest_claiming_needs_range/);
  const applyQuest = addQuest({ claimingAllowed: true, claimRangeMinutes: 10 });
  await assert.rejects(applyQuest, /Quest_claiming_needs_range/);
});

test("a poster cannot be hired on their own quest", async () => {
  const posterId = await addPerson();
  await assert.rejects(
    addQuest({ posterId, hiredWorkerId: posterId }),
    /Quest_poster_is_not_worker/,
  );
});

test("a worker has one offer on a quest", async () => {
  const { id: questId } = await addQuest();
  const workerId = await addPerson();
  await db.offer.create({ data: { questId, workerId } });
  await assert.rejects(db.offer.create({ data: { questId, workerId } }), { code: "P2002" });
});

test("a chat belongs to a quest or a repeating job, never both or neither", async () => {
  const { id: questId, posterId } = await addQuest();
  const workerId = await addPerson();
  const { id: repeatId } = await db.questRepeat.create({ data: { posterId, rule: "weekly" } });
  await db.chat.create({ data: { posterId, workerId, questId } });
  await db.chat.create({ data: { posterId, workerId, repeatId } });
  const neither = db.chat.create({ data: { posterId, workerId } });
  await assert.rejects(neither, /Chat_quest_or_repeat/);
  const other = await addPerson();
  const both = db.chat.create({ data: { posterId, workerId: other, questId, repeatId } });
  await assert.rejects(both, /Chat_quest_or_repeat/);
});

test("a repeating job keeps one chat per worker", async () => {
  const [posterId, workerId, backupId] = [await addPerson(), await addPerson(), await addPerson()];
  const { id: repeatId } = await db.questRepeat.create({ data: { posterId, rule: "weekly" } });
  await db.chat.create({ data: { posterId, workerId, repeatId } });
  await db.chat.create({ data: { posterId, workerId: backupId, repeatId } });
  const second = db.chat.create({ data: { posterId, workerId, repeatId } });
  await assert.rejects(second, { code: "P2002" });
});

test("a score is from 1 to 5", async () => {
  const { id: questId, posterId } = await addQuest();
  const rate = (score: number) =>
    addPerson().then((fromId) =>
      db.rating.create({
        data: {
          questId,
          fromId,
          toId: posterId,
          scores: { create: { measure: "friendliness", score } },
        },
      }),
    );
  await rate(1);
  await rate(5);
  await assert.rejects(rate(0), /RatingScore_one_to_five/);
  await assert.rejects(rate(6), /RatingScore_one_to_five/);
});

test("only a split decision has a split amount", async () => {
  const { id: questId } = await addQuest();
  const decidingAdminId = await addPerson();
  const decision = {
    questId,
    status: "decided",
    strike: "neither",
    strikeReason: "Both acted fairly",
    decisionReason: "Half the work was done",
    decidedAt: two,
    decidingAdminId,
  } as const;
  await db.dispute.create({ data: { questId, status: "fix_requested" } });
  await db.dispute.create({ data: { ...decision, outcome: "split", splitWorkerCents: 2000 } });
  const noAmount = db.dispute.create({ data: { ...decision, outcome: "split" } });
  await assert.rejects(noAmount, /Dispute_split_has_amount/);
  const extraAmount = db.dispute.create({
    data: { ...decision, outcome: "refund_poster", splitWorkerCents: 2000 },
  });
  await assert.rejects(extraAmount, /Dispute_split_has_amount/);
});

async function decidedDispute() {
  const { id: questId } = await addQuest();
  return {
    questId,
    status: "decided",
    outcome: "pay_worker",
    strike: "poster",
    strikeReason: "Did not answer",
    decisionReason: "The work is done",
    decidedAt: two,
    decidingAdminId: await addPerson(),
  } satisfies Prisma.DisputeUncheckedCreateInput;
}

test("a decision is saved whole, and a different admin handles the appeal", async () => {
  const decided = await decidedDispute();
  const appeal = { appealedAt: two, appealedById: await addPerson(), appealReason: "Not true" };
  const half = db.dispute.create({
    data: { ...decided, strikeReason: null },
  });
  await assert.rejects(half, /Dispute_decision_is_whole/);
  const sameAdmin = db.dispute.create({
    data: {
      ...decided,
      ...appeal,
      status: "appealed",
      appealAdminId: decided.decidingAdminId,
    },
  });
  await assert.rejects(sameAdmin, /Dispute_appeal_has_new_admin/);
});

test("a dispute has a decision exactly when its status says so", async () => {
  const decided = await decidedDispute();
  const { questId } = decided;
  await db.dispute.create({ data: decided });
  const empty = db.dispute.create({ data: { questId, status: "decided" } });
  await assert.rejects(empty, /Dispute_decision_fits_status/);
  for (const status of ["reported", "fix_requested", "fix_refused", "open"] as const) {
    await db.dispute.create({ data: { questId, status } });
    const tooEarly = db.dispute.create({ data: { ...decided, status } });
    await assert.rejects(tooEarly, /Dispute_decision_fits_status/);
  }
  await db.dispute.create({ data: { ...decided, status: "finished" } });
  await db.dispute.create({ data: { questId, status: "finished" } });
});

test("a dispute has a whole appeal exactly when its status says so", async () => {
  const decided = await decidedDispute();
  const { questId } = decided;
  const adminId = await addPerson();
  const appeal = { appealedAt: two, appealedById: await addPerson(), appealReason: "Not true" };
  await db.dispute.create({ data: { ...decided, ...appeal, status: "appealed" } });
  await db.dispute.create({
    data: { ...decided, ...appeal, status: "finished", appealAdminId: adminId },
  });

  const noDecision = db.dispute.create({ data: { questId, ...appeal, status: "appealed" } });
  await assert.rejects(noDecision, /Dispute_decision_fits_status/);
  const noAppeal = db.dispute.create({ data: { ...decided, status: "appealed" } });
  await assert.rejects(noAppeal, /Dispute_appeal_fits_status/);
  const notYet = db.dispute.create({ data: { ...decided, ...appeal } });
  await assert.rejects(notYet, /Dispute_appeal_fits_status/);
  const neverDecided = db.dispute.create({ data: { questId, ...appeal, status: "finished" } });
  await assert.rejects(neverDecided, /Dispute_appeal_fits_status/);

  const appealed = { ...decided, ...appeal, status: "appealed" } as const;
  for (const data of [
    { ...appealed, appealedById: null },
    { ...appealed, appealReason: null },
    { ...decided, appealReason: "Not true" },
    { ...decided, appealAdminId: adminId },
    { ...decided, appealFileId: randomUUID() },
  ]) {
    await assert.rejects(db.dispute.create({ data }), /Dispute_appeal_is_whole/);
  }
});

test("light or dark follows the phone until the person picks one", async () => {
  const accountId = await addPerson();
  const { colorMode } = await db.profile.findUniqueOrThrow({ where: { accountId } });
  assert.equal(colorMode, "auto");
  await db.profile.update({ where: { accountId }, data: { colorMode: "dark" } });

  // Prisma fills in the default itself, so ask the database for its own.
  const { rows } = await postgres.query(
    `SELECT column_default FROM information_schema.columns WHERE table_name = 'Profile' AND column_name = 'colorMode'`,
  );
  assert.deepEqual(rows, [{ column_default: `'auto'::"ColorMode"` }]);
});

test("a silent panic never records telling the other person", async () => {
  const accountId = await addPerson();
  await db.safetyAlert.create({
    data: { accountId, kind: "workplace_accident", posterNotifiedAt: noon },
  });
  const panic = db.safetyAlert.create({
    data: { accountId, kind: "silent_panic", posterNotifiedAt: noon },
  });
  await assert.rejects(panic, /SafetyAlert_panic_stays_silent/);
});

test("nobody can favorite or block themselves", async () => {
  const id = await addPerson();
  const favorite = db.favorite.create({ data: { accountId: id, personId: id } });
  await assert.rejects(favorite, /Favorite_not_self/);
  const block = db.blockedPerson.create({ data: { blockerId: id, blockedId: id } });
  await assert.rejects(block, /BlockedPerson_not_self/);
});

test("an answered request keeps no input and no lease", async () => {
  const accountId = await addPerson();
  const request = () => ({ accountId, requestId: randomUUID(), action: "hire", inputHash: "abc" });
  const lease = { input: {}, leaseId: randomUUID(), leaseUntil: two };
  await db.actionRequest.create({ data: { ...request(), ...lease } });
  await db.actionRequest.create({ data: { ...request(), answer: { ok: true } } });
  for (const extra of [{ input: {} }, { leaseId: lease.leaseId, leaseUntil: two }]) {
    const data = { ...request(), answer: { ok: true }, ...extra };
    await assert.rejects(db.actionRequest.create({ data }), /ActionRequest_answered_is_tidy/);
  }
  const half = db.actionRequest.create({ data: { ...request(), leaseUntil: two } });
  await assert.rejects(half, /ActionRequest_lease_is_whole/);
});

test("only an answered request may have no action", async () => {
  const accountId = await addPerson();
  const answer = { ok: false, code: "taken_back" };
  await db.actionRequest.create({ data: { accountId, requestId: randomUUID(), answer } });
  for (const data of [{}, { action: "hire", answer }, { inputHash: "abc", answer }]) {
    const broken = db.actionRequest.create({
      data: { accountId, requestId: randomUUID(), ...data },
    });
    await assert.rejects(broken, /ActionRequest_names_its_action/);
  }
});

test("one event tells each person once, and can tell many people", async () => {
  const accountId = await addPerson();
  const news = { eventKey: "hired/1", kind: "hired", newestLine: "You got the job" };
  await db.notification.create({ data: { ...news, accountId } });
  await db.notification.create({ data: { ...news, accountId: await addPerson() } });
  await db.notification.create({ data: { ...news, accountId, eventKey: "hired/2" } });
  const again = db.notification.create({ data: { ...news, accountId } });
  await assert.rejects(again, { code: "P2002" });
});

test("the same kind and key is one job", async () => {
  const job = { kind: "send_push", key: randomUUID(), runAt: noon };
  await db.job.create({ data: job });
  await db.job.create({ data: { ...job, kind: "expire" } });
  await assert.rejects(db.job.create({ data: job }), { code: "P2002" });
});

test("a job's lease has an owner and an end, and a stuck job has no lease", async () => {
  const job = () => ({ kind: "send_push", key: randomUUID(), runAt: noon });
  const lease = { leaseId: randomUUID(), leaseUntil: two };
  await db.job.create({ data: { ...job(), ...lease } });
  await db.job.create({ data: { ...job(), stuckAt: two } });
  for (const half of [{ leaseId: lease.leaseId }, { leaseUntil: two }]) {
    await assert.rejects(db.job.create({ data: { ...job(), ...half } }), /Job_lease_is_whole/);
  }
  const both = db.job.create({ data: { ...job(), ...lease, stuckAt: two } });
  await assert.rejects(both, /Job_stuck_has_no_lease/);
});

test("a file can't be used before the server has checked it", async () => {
  const file = async (dates: { arrivedAt?: Date; usedAt?: Date }) =>
    db.storedFile.create({
      data: {
        ownerId: await addPerson(),
        storageKey: randomUUID(),
        contentType: "image/jpeg",
        sizeBytes: 1,
        ...dates,
      },
    });
  await file({});
  await file({ arrivedAt: noon });
  await file({ arrivedAt: noon, usedAt: two });
  await assert.rejects(file({ usedAt: two }), /StoredFile_used_was_checked/);
});

const crime = "Someone reported a theft.";

async function standingCase() {
  const [accountId, admin, otherAdmin] = [await addPerson(), await addPerson(), await addPerson()];
  const pause = {
    pausedAt: noon,
    pausedById: admin,
    pauseReason: "crime",
    pauseWhy: crime,
  } as const;
  const close = {
    closedAt: two,
    closedById: admin,
    closeReason: "crime",
    closeWhy: crime,
  } as const;
  const appeal = { appeal: "It wasn't me.", appealedAt: two };
  const add = (data: Partial<Prisma.StandingUncheckedCreateInput>) =>
    db.standing.create({ data: { accountId, ...data } });
  return { accountId, admin, otherAdmin, pause, close, appeal, add };
}

test("an account can be paused, closed, appealed and opened again, and then paused once more", async () => {
  const { otherAdmin, pause, close, appeal, add } = await standingCase();
  const { id } = await add({ ...pause, side: "I was away.", sideSentAt: noon });
  await assert.rejects(add(pause), { code: "P2002" });
  const change = (data: Prisma.StandingUncheckedUpdateInput) =>
    db.standing.update({ where: { id }, data });
  await change({ ...close, numberMark: randomUUID() });
  await assert.rejects(add(pause), { code: "P2002" });
  await change({ ...appeal, appealAdminId: otherAdmin, appealDecidedAt: two });
  const end = { endedAt: two, endedById: otherAdmin };
  // A number is let go when its account opens again.
  await assert.rejects(change(end), /Standing_mark_means_closed/);
  await change({ ...end, numberMark: null });
  await add(pause);
});

test("a pause, a closing and an end each say who, when and why", async () => {
  const { admin, pause, close, add } = await standingCase();
  await assert.rejects(add({}), /Standing_is_paused_or_closed/);
  for (const missing of Object.keys(pause)) {
    await assert.rejects(add({ ...close, ...pause, [missing]: null }), /Standing_pause_is_whole/);
  }
  for (const missing of Object.keys(close)) {
    await assert.rejects(add({ ...pause, ...close, [missing]: null }), /Standing_closing_is_whole/);
  }
  await assert.rejects(add({ ...pause, endedAt: two }), /Standing_end_is_whole/);
  await assert.rejects(add({ ...pause, endedById: admin }), /Standing_end_is_whole/);
});

test("a side answers a pause, an appeal answers a closing, and a decision answers an appeal", async () => {
  const { otherAdmin, pause, close, appeal, add } = await standingCase();
  const side = { side: "I was away.", sideSentAt: noon };
  const decision = { appealAdminId: otherAdmin, appealDecidedAt: two };
  await assert.rejects(add({ ...close, ...side }), /Standing_side_answers_a_pause/);
  await assert.rejects(add({ ...pause, side: side.side }), /Standing_side_answers_a_pause/);
  await assert.rejects(add({ ...pause, ...appeal }), /Standing_appeal_answers_a_closing/);
  const noDate = { appeal: appeal.appeal };
  await assert.rejects(add({ ...close, ...noDate }), /Standing_appeal_answers_a_closing/);
  await assert.rejects(add({ ...close, ...decision }), /Standing_decision_answers_an_appeal/);
  const noAdmin = { ...appeal, appealDecidedAt: two };
  await assert.rejects(add({ ...close, ...noAdmin }), /Standing_decision_answers_an_appeal/);
});

test("a different admin decides an appeal, and nobody decides about their own account", async () => {
  const { accountId, admin, pause, close, appeal, add } = await standingCase();
  const sameAdmin = add({ ...close, ...appeal, appealAdminId: admin, appealDecidedAt: two });
  await assert.rejects(sameAdmin, /Standing_appeal_has_new_admin/);
  const own = /Standing_nobody_decides_their_own/;
  await assert.rejects(add({ ...pause, pausedById: accountId }), own);
  await assert.rejects(add({ ...close, closedById: accountId }), own);
  const ownAppeal = { ...appeal, appealAdminId: accountId, appealDecidedAt: two };
  await assert.rejects(add({ ...close, ...ownAppeal }), own);
  await assert.rejects(add({ ...pause, endedAt: two, endedById: accountId }), own);
});

test("only a closed account keeps a mark of its number, and it stays after a delete", async () => {
  const { accountId, pause, close, add } = await standingCase();
  const numberMark = randomUUID();
  await assert.rejects(add({ ...pause, numberMark }), /Standing_mark_means_closed/);
  await add({ ...close, numberMark });
  const other = await standingCase();
  await assert.rejects(other.add({ ...close, numberMark }), { code: "P2002" });
  await db.profile.delete({ where: { accountId } });
  await assert.rejects(db.account.delete({ where: { id: accountId } }), { code: "P2003" });
  assert.ok(await db.standing.findUnique({ where: { numberMark } }));
});

async function checkCase() {
  const [accountId, admin] = [await addPerson(), await addPerson()];
  const answered = { answeredAt: noon, rulesVersion: 1 };
  const fine = { answer: "fine", ...answered } as const;
  const no = { answer: "no", reason: "sexual", ...answered } as const;
  const file = () =>
    db.storedFile.create({
      data: {
        ownerId: accountId,
        storageKey: randomUUID(),
        contentType: "image/jpeg",
        sizeBytes: 1,
      },
    });
  const add = (data: Partial<Prisma.ContentCheckUncheckedCreateInput>) =>
    db.contentCheck.create({ data: { accountId, place: "post", ...data } });
  return { accountId, admin, fine, no, file, add };
}

const typed = [{ field: "title", text: "Words" }];

test("a check's answer is whole, and only a no must say why", async () => {
  const { fine, no, add } = await checkCase();
  await add({ words: typed });
  await add(fine);
  await add({ ...no, words: typed });
  // A call for help breaks no rule, so it has no reason.
  await add({ ...no, answer: "not_sure", reason: null, callForHelp: true, words: typed });
  for (const missing of ["answer", "answeredAt", "rulesVersion"]) {
    await assert.rejects(add({ ...fine, [missing]: null }), /ContentCheck_answer_is_whole/);
  }
  await assert.rejects(add({ ...no, reason: null }), /ContentCheck_no_has_a_reason/);
  const doubt = /ContentCheck_reason_needs_a_doubt/;
  await assert.rejects(add({ ...fine, reason: "sexual" }), doubt);
  await assert.rejects(add({ reason: "sexual" }), doubt);
});

test("fine words are never kept, and a check is about words or one photo", async () => {
  const { fine, no, file, add } = await checkCase();
  await assert.rejects(add({ ...fine, words: typed }), /ContentCheck_fine_keeps_no_words/);
  const { id: fileId } = await file();
  await assert.rejects(add({ ...no, words: typed, fileId }), /ContentCheck_words_or_photo/);
});

test("a photo has one answer, and can't be deleted while it has one", async () => {
  const { no, fine, file, add } = await checkCase();
  const { id } = await file();
  await add({ ...no, fileId: id });
  await assert.rejects(add({ ...fine, fileId: id }), { code: "P2002" });
  await assert.rejects(db.storedFile.delete({ where: { id } }), { code: "P2003" });
  await db.contentCheck.delete({ where: { fileId: id } });
  await db.storedFile.delete({ where: { id } });
});

test("another look is asked about a no or an unsure answer, and decided or held by someone else", async () => {
  const { accountId, admin, fine, no, add } = await checkCase();
  const ask = { askedAt: two, askedLine: "It's a garden knife." };
  const look = { lookedAt: two, lookedById: admin, letUp: true };
  const hold = { heldAt: two, heldById: admin };
  await add({ ...no, ...ask, ...look });
  await add({ ...no, askedAt: two, ...hold });
  // An unsure photo stays back, so the person can ask about that too.
  await add({ ...no, answer: "not_sure", ...ask });
  const doubt = /ContentCheck_asked_about_a_doubt/;
  await assert.rejects(add({ ...fine, askedAt: two }), doubt);
  await assert.rejects(add({ askedAt: two }), doubt);
  await assert.rejects(add({ ...no, ...ask, askedAt: null }), /ContentCheck_line_was_asked/);
  for (const missing of Object.keys(look)) {
    await assert.rejects(add({ ...no, ...look, [missing]: null }), /ContentCheck_look_is_whole/);
  }
  for (const missing of Object.keys(hold)) {
    await assert.rejects(add({ ...no, ...hold, [missing]: null }), /ContentCheck_hold_is_whole/);
  }
  const own = /ContentCheck_nobody_decides_their_own/;
  await assert.rejects(add({ ...no, ...look, lookedById: accountId }), own);
  await assert.rejects(add({ ...no, ...hold, heldById: accountId }), own);
});

test("who opened a photo on the list goes when its answer goes", async () => {
  const { admin, no, file, add } = await checkCase();
  const { id: checkId } = await add({ ...no, fileId: (await file()).id });
  await db.contentOpening.create({ data: { checkId, adminId: admin } });
  await db.contentCheck.delete({ where: { id: checkId } });
  assert.equal(await db.contentOpening.count({ where: { checkId } }), 0);
});

test("a yes to the check names a version, and a no names none", async () => {
  const accountId = await addPerson();
  const answer = (version: number | null) =>
    db.checkAgreement.create({ data: { accountId, version } });
  await answer(1);
  await answer(null);
  await assert.rejects(answer(0), /CheckAgreement_version_counts_from_1/);
});

test("deleting a profile keeps the job record", async () => {
  const quest = await addQuest();
  await db.profile.delete({ where: { accountId: quest.posterId } });
  assert.ok(await db.quest.findUnique({ where: { id: quest.id } }));
  await assert.rejects(db.account.delete({ where: { id: quest.posterId } }), { code: "P2003" });
});
