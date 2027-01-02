// Ends posts nobody was booked for, with a clock the test moves, on a real database.
import assert from "node:assert/strict";
import { mock } from "node:test";

import {
  hire,
  hour,
  load,
  minute,
  offer,
  paidJob,
  helpRequest,
  postingTest,
  raceTest,
  type SentQuest,
  told,
  type World,
} from "../../../tests/posting.ts";
import type { Prisma } from "../../prisma/generated/client.ts";
import { inTransaction } from "../actions/repeat/request.ts";
import { createPostEndings } from "./end.ts";

const day = 24 * hour;
const inSixWeeks: SentQuest = {
  ...paidJob,
  startsAt: "2027-02-15T16:00:00.000Z",
  endsAt: "2027-02-15T19:00:00.000Z",
};
const title = `“${paidJob.title}”`;

/** What the other sections' steps were called with, and a way to run the job. */
async function endingsOf({ db, clock }: World) {
  // The sample quests are old enough to end too.
  await db.quest.updateMany({ data: { status: "done" } });
  const steps: string[] = [];
  let failOn = "";
  const step = (name: string) => (_tx: Prisma.TransactionClient, questId: string) => {
    if (questId === failOn) return Promise.reject(new Error("Pat's private address"));
    steps.push(`${name} ${questId}`);
    return Promise.resolve();
  };
  const endings = createPostEndings({
    db,
    clock,
    endHiring: step("endHiring"),
    savedAfterChange: step("savedAfterChange"),
  });
  return {
    ...endings,
    steps,
    fail: (questId: string) => {
      failOn = questId;
    },
    run: endings.jobs.end_old_posts.run,
  };
}

const read = async ({ db }: World, id: string) => {
  const quest = await db.quest.findUniqueOrThrow({ where: { id } });
  return [quest.status, quest.endedBecause, quest.canceledById];
};
const up = ["open", null, null];
const expired = ["canceled", "expired", null];
const passed = ["canceled", "job_passed", null];

const posterNews = (questId: string, line: string) => ({ kind: "quest_expired", questId, line });
const offererNews = (questId: string) => ({
  kind: "quest_ended",
  questId,
  line: `${title} is no longer up. Nobody was booked.`,
});

await postingTest("a post ends after 30 days, and each person hears of it once", async (world) => {
  const { run, steps } = await endingsOf(world);
  const questId = await world.post(paidJob);
  await offer(world, questId);
  world.pass(30 * day - minute);
  await run();
  assert.deepEqual(await read(world, questId), up);
  assert.deepEqual(steps, []);

  world.pass(2 * minute);
  await run();
  await run();
  assert.deepEqual(await read(world, questId), expired);
  const { canceledAt } = await world.db.quest.findUniqueOrThrow({ where: { id: questId } });
  assert.deepEqual(canceledAt, world.clock());
  assert.deepEqual(steps, [`endHiring ${questId}`, `savedAfterChange ${questId}`]);
  const line = `${title} was up for 30 days and nobody was booked. You can post it again.`;
  assert.deepEqual(await told(world, world.pat), [posterNews(questId, line)]);
  assert.deepEqual(await told(world, world.sam), [offererNews(questId)]);
});

await postingTest("a post for a later day stays up until that day has passed", async (world) => {
  const { run } = await endingsOf(world);
  const questId = await world.post(inSixWeeks);
  world.pass(31 * day);
  await run();
  assert.deepEqual(await read(world, questId), up);
  assert.equal((await load(world, "loadQuest", { questId }, world.sam)).status, "open");

  const endsIn = Date.parse(inSixWeeks.endsAt) - world.clock().getTime();
  world.pass(endsIn - minute);
  await run();
  assert.deepEqual(await read(world, questId), up);
  world.pass(2 * minute);
  await run();
  assert.deepEqual(await read(world, questId), passed);
  const line = `The day for ${title} passed and nobody was booked. You can post it again.`;
  assert.deepEqual(await told(world, world.pat), [posterNews(questId, line)]);
});

await postingTest("an edit moves the day, but never the 30 days", async (world) => {
  const { run } = await endingsOf(world);
  const [stays, closer, renamed] = [
    await world.post(inSixWeeks),
    await world.post(inSixWeeks),
    await world.post(inSixWeeks),
  ];
  world.pass(29 * day);
  const tomorrow = {
    startsAt: new Date(world.clock().getTime() + 2 * hour).toISOString(),
    endsAt: new Date(world.clock().getTime() + 5 * hour).toISOString(),
  };
  const edit = (questId: string, quest: SentQuest) =>
    world.outcome("editQuest", { questId, quest });
  assert.equal(await edit(closer, { ...inSixWeeks, ...tomorrow }), "ok");
  assert.equal(await edit(renamed, { ...inSixWeeks, title: "Rake it all" }), "ok");
  world.pass(day + minute);
  await run();
  assert.deepEqual(await read(world, stays), up);
  assert.deepEqual(await read(world, closer), expired);
  assert.deepEqual(await read(world, renamed), up);
});

await postingTest("only a post with nobody booked ends", async (world) => {
  const { run } = await endingsOf(world);
  const { db, pat, sam } = world;
  const hidden = await world.post(paidJob);
  await db.quest.update({ where: { id: hidden }, data: { status: "private" } });
  const others = ["booked", "on_the_way", "working", "proof_sent", "dispute", "done"] as const;
  const kept: string[] = [];
  for (const status of others) {
    const id = await world.post(paidJob);
    await db.quest.update({ where: { id }, data: { status, hiredWorkerId: sam } });
    kept.push(id);
  }
  const byHand = await world.post(paidJob);
  await db.quest.update({
    where: { id: byHand },
    data: { status: "canceled", canceledById: pat },
  });
  world.pass(31 * day);
  await run();
  assert.deepEqual(await read(world, hidden), expired);
  for (const [at, id] of kept.entries()) {
    assert.deepEqual(await read(world, id), [others[at], null, null]);
  }
  assert.deepEqual(await read(world, byHand), ["canceled", null, pat]);
});

await postingTest("a post that fails is undone and doesn't stop the others", async (world) => {
  const { run, fail } = await endingsOf(world);
  const logged = mock.method(console, "error", () => undefined);
  try {
    const first = await world.post(paidJob);
    await offer(world, first);
    world.pass(minute);
    const second = await world.post(paidJob);
    world.pass(30 * day);
    fail(first);
    await run();
    assert.deepEqual(await read(world, first), up);
    assert.deepEqual(await told(world, world.sam), []);
    assert.deepEqual(await read(world, second), expired);
    const lines = logged.mock.calls.map(({ arguments: [line] }: { arguments: unknown[] }) => line);
    assert.equal(lines.length, 1);
    assert.match(String(lines[0]), new RegExp(`Could not end quest ${first}`));
    assert.doesNotMatch(String(lines[0]), /private address/);

    fail("");
    await run();
    assert.deepEqual(await read(world, first), expired);
  } finally {
    logged.mock.restore();
  }
});

await postingTest("a cancel by hand saves who did it, and only tells the others", async (world) => {
  const { endPost, steps } = await endingsOf(world);
  const { db, pat, sam } = world;
  const questId = await world.post(paidJob);
  await offer(world, questId);
  const cancel = () =>
    db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "Quest" WHERE "id" = ${questId}::uuid FOR UPDATE`;
      const quest = await tx.quest.findUniqueOrThrow({ where: { id: questId } });
      return endPost(tx, quest, { canceledById: pat });
    });
  assert.equal(await cancel(), true);
  assert.equal(await cancel(), false);
  assert.deepEqual(await read(world, questId), ["canceled", null, pat]);
  assert.equal(steps.length, 2);
  assert.deepEqual(await told(world, pat), []);
  assert.deepEqual(await told(world, sam), [offererNews(questId)]);
});

await postingTest("a closed account takes its own open posts down, or none", async (world) => {
  const { endOpenPosts } = await endingsOf(world);
  const { db, pat, sam, verify } = world;
  await verify(sam);
  const open = await world.post(paidJob);
  const hidden = await world.post(paidJob);
  await db.quest.update({ where: { id: hidden }, data: { status: "private" } });
  const booked = await world.post(paidJob);
  await hire(world, booked, "booked");
  const sams = await world.post(paidJob, sam);
  await offer(world, open);

  const close = (after: () => void) =>
    inTransaction(db, async (tx) => {
      await endOpenPosts(tx, pat, "account_closed");
      after();
    });
  const failed = close(() => {
    throw new Error("The closing failed");
  });
  await assert.rejects(failed, /The closing failed/);
  assert.deepEqual(await read(world, open), up);
  assert.deepEqual(await told(world, sam), []);

  await close(() => undefined);
  for (const id of [open, hidden]) {
    assert.deepEqual(await read(world, id), ["canceled", "account_closed", null]);
  }
  assert.deepEqual(await read(world, booked), ["booked", null, null]);
  assert.deepEqual(await read(world, sams), up);
  // The worker isn't told why, and the poster already knows.
  assert.deepEqual(await told(world, sam), [offererNews(open)]);
  assert.deepEqual(await told(world, pat), []);
});

await postingTest("the poster sees why a post ended, and others see it is gone", async (world) => {
  const { run } = await endingsOf(world);
  const paid = await world.post(paidJob);
  const help = await world.post(helpRequest);
  await offer(world, paid);
  const before = await load(world, "loadMyPost", { questId: paid });
  assert.deepEqual([before.endedBecause, before.cardBack], [null, null]);

  world.pass(31 * day);
  await run();
  const after = await load(world, "loadMyPost", { questId: paid });
  assert.deepEqual([after.endedBecause, after.cardBack], ["expired", "done"]);
  const helped = await load(world, "loadMyPost", { questId: help });
  assert.deepEqual([helped.endedBecause, helped.cardBack], ["expired", null]);
  const { posts } = await load(world, "listMyPosts", { show: "finished", cursor: null });
  assert.deepEqual(
    posts
      .filter(({ status }) => status === "canceled")
      .map(({ questId, endedBecause }) => [questId, endedBecause])
      .sort(),
    [
      [paid, "expired"],
      [help, "expired"],
    ].sort(),
  );
  // Only its poster may read the reason, because "account_closed" says something about a person.
  for (const read of ["loadQuest", "loadMyPost"] as const) {
    assert.notEqual(await world.outcome(read, { questId: paid }, world.sam), "ok");
  }
});

await postingTest(
  "money that may be held for a booked job is never called returned",
  async (world) => {
    const questId = await world.post(paidJob);
    await hire(world, questId, "canceled");
    assert.equal((await load(world, "loadMyPost", { questId })).cardBack, null);
  },
);

await raceTest("two runs, an edit and a booking at the same moment: one wins", async (world) => {
  const { run, steps } = await endingsOf(world);
  const { db, pat, sam } = world;
  const book = (questId: string) =>
    db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "Quest" WHERE "id" = ${questId}::uuid FOR UPDATE`;
      const { status } = await tx.quest.findUniqueOrThrow({ where: { id: questId } });
      if (status !== "open") return false;
      await tx.quest.update({
        where: { id: questId },
        data: { status: "booked", hiredWorkerId: sam },
      });
      return true;
    });
  for (let round = 0; round < 8; round += 1) {
    const [toBook, toEdit] = [
      await world.post(paidJobFrom(world)),
      await world.post(paidJobFrom(world)),
    ];
    await offer(world, toBook);
    world.pass(30 * day + minute);
    const later = { ...paidJobFrom(world), title: paidJob.title };
    const [, , booked, edited] = await Promise.all([
      run(),
      run(),
      book(toBook),
      world.outcome("editQuest", { questId: toEdit, quest: later }),
    ]);
    assert.deepEqual(await read(world, toBook), booked ? ["booked", null, null] : expired);
    assert.deepEqual(await read(world, toEdit), edited === "ok" ? up : expired);
    if (edited !== "ok") assert.equal(edited, "quest_closed");
    for (const questId of [toBook, toEdit]) {
      const [status] = await read(world, questId);
      const times = status === "canceled" ? 1 : 0;
      assert.equal(steps.filter((step) => step === `endHiring ${questId}`).length, times);
      const where = { questId, accountId: pat, kind: "quest_expired" };
      assert.equal(await db.notification.count({ where }), times);
    }
    await db.quest.updateMany({ data: { status: "done" } });
  }
});

/** The same job on the day after the test's own clock. */
function paidJobFrom({ clock }: World): SentQuest {
  const date = new Date(clock().getTime() + day).toISOString().slice(0, 10);
  return { ...paidJob, startsAt: `${date}T18:00:00.000Z`, endsAt: `${date}T21:00:00.000Z` };
}
