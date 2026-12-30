// Asks for extra work, and posts a denied ask as its own quest, through the real entry point.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import {
  helpRequest,
  hire,
  load,
  paidJob,
  postingTest,
  raceTest,
  told,
  type World,
} from "../../../tests/posting.ts";

const latch = { description: "Fix the gate latch", addedPayCents: 2000 };

/** A paid job Sam was hired for. */
async function bookedJob(world: World, quest: typeof paidJob | typeof helpRequest = paidJob) {
  const questId = await world.post(quest);
  await hire(world, questId, "booked");
  return questId;
}

const ask = (world: World, questId: string, extra: object = latch, as = world.pat) =>
  world.outcome("addExtraWork", { questId, ...extra }, as);

async function deniedAsk(world: World): Promise<string> {
  const { data } = await world.send("addExtraWork", { questId: await bookedJob(world), ...latch });
  const { extraWorkId } = data as { extraWorkId: string };
  await world.db.extraWork.update({ where: { id: extraWorkId }, data: { status: "denied" } });
  return extraWorkId;
}

await postingTest(
  "extra work is asked of the hired worker, and the job stays as agreed",
  async (world) => {
    const questId = await bookedJob(world);
    const before = await world.db.quest.findUniqueOrThrow({ where: { id: questId } });
    const { data } = await world.send("addExtraWork", { questId, ...latch });
    const [saved] = await world.db.extraWork.findMany();
    assert.deepEqual(data, { extraWorkId: saved?.id });
    assert.deepEqual(
      [saved?.questId, saved?.workerId, saved?.description, saved?.addedPayCents, saved?.status],
      [questId, world.sam, latch.description, 2000, "pending"],
    );
    assert.deepEqual(await world.db.quest.findUniqueOrThrow({ where: { id: questId } }), before);
  },
);

await postingTest(
  "extra work on a paid job adds $5 to $99,999, in whole dollars",
  async (world) => {
    const questId = await bookedJob(world);
    for (const addedPayCents of [0, 400, 499, 550, 9_999_950, 10_000_000]) {
      const { code, message } = await world.send("addExtraWork", {
        questId,
        ...latch,
        addedPayCents,
      });
      assert.deepEqual(
        [code, message],
        ["bad_input", "Extra work starts at $5 and goes up to $99,999."],
        String(addedPayCents),
      );
    }
    assert.equal(await world.db.extraWork.count(), 0);
    assert.equal(await world.db.notification.count(), 0);
    for (const addedPayCents of [500, 9_999_900]) {
      assert.equal(await ask(world, questId, { ...latch, addedPayCents }), "ok");
      await world.db.extraWork.updateMany({ data: { status: "denied" } });
    }
  },
);

await postingTest("the hired worker is told about each ask once", async (world) => {
  const { db, sam } = world;
  const questId = await bookedJob(world);
  const news = {
    kind: "extra_work_asked",
    questId,
    line: `Pat asked for extra work on “${paidJob.title}”.`,
  };
  assert.equal(await ask(world, questId), "ok");
  assert.equal(await ask(world, questId), "ok");
  assert.equal(await ask(world, questId, { ...latch, addedPayCents: 2500 }), "extra_work_waiting");
  assert.deepEqual(await told(world, sam), [news]);
  assert.equal(await db.notification.count(), 1);
  assert.equal(await db.job.count({ where: { kind: "send_push" } }), 1);

  // A booked job stands with all its steps, so a block doesn't keep the worker from hearing.
  await db.extraWork.updateMany({ data: { status: "denied" } });
  await world.block(sam, world.pat);
  assert.equal(await ask(world, questId), "ok");
  assert.deepEqual(await told(world, sam), [news, news]);
});

await postingTest("extra work is only for a live job with someone hired", async (world) => {
  const { db } = world;
  const questId = await world.post(paidJob);
  assert.equal(await ask(world, questId), "job_not_live");
  await hire(world, questId, "booked");
  const over = ["proof_sent", "fix_asked", "dispute", "done", "canceled", "private"] as const;
  for (const status of over) {
    await db.quest.update({ where: { id: questId }, data: { status } });
    assert.equal(await ask(world, questId), "job_not_live", status);
  }
  assert.equal(await db.extraWork.count(), 0);
  for (const status of ["booked", "on_the_way", "working"] as const) {
    await db.quest.update({ where: { id: questId }, data: { status } });
    assert.equal(await ask(world, questId), "ok", status);
    await db.extraWork.deleteMany();
  }
});

await postingTest(
  "one ask is open at a time, and the same one again adds nothing",
  async (world) => {
    const questId = await bookedJob(world);
    const first = await world.send("addExtraWork", { questId, ...latch });
    assert.deepEqual(await world.send("addExtraWork", { questId, ...latch }), first);
    const other = await world.send("addExtraWork", { questId, ...latch, addedPayCents: 2500 });
    assert.equal(other.code, "extra_work_waiting");
    assert.equal(other.message, "Sam hasn’t answered your last one yet.");
    assert.equal(await world.db.extraWork.count(), 1);

    for (const status of ["accepted", "denied"] as const) {
      await world.db.extraWork.updateMany({ where: { status: "pending" }, data: { status } });
      assert.equal(await ask(world, questId), "ok");
    }
    assert.equal(await world.db.extraWork.count(), 3);
  },
);

await raceTest("two asks at the same moment: one gets in", async (world) => {
  for (let round = 0; round < 5; round += 1) {
    const questId = await bookedJob(world);
    const other = { ...latch, description: "Sweep the porch" };
    const answers = await Promise.all([ask(world, questId), ask(world, questId, other)]);
    assert.deepEqual(answers.toSorted(), ["extra_work_waiting", "ok"]);
    assert.equal(await world.db.extraWork.count({ where: { questId } }), 1);
  }
});

await postingTest("a help request can get extra work, but never pay", async (world) => {
  const questId = await bookedJob(world, helpRequest);
  const paid = await world.send("addExtraWork", { questId, ...latch });
  assert.deepEqual([paid.code, paid.message], ["bad_input", "A help request has no pay."]);
  assert.equal(await ask(world, questId, { ...latch, addedPayCents: 0 }), "ok");
});

await postingTest("only the poster can add extra work", async (world) => {
  const questId = await bookedJob(world);
  const theirs = await world.send("addExtraWork", { questId, ...latch }, world.sam);
  const missing = { questId: randomUUID(), ...latch };
  assert.equal(theirs.code, "not_found");
  assert.deepEqual(theirs, await world.send("addExtraWork", missing, world.sam));
  assert.equal(await world.db.extraWork.count(), 0);
});

await postingTest("a denied ask becomes its own quest, once", async (world) => {
  const fromExtraWorkId = await deniedAsk(world);
  const post = { postKey: randomUUID(), quest: paidJob, fromExtraWorkId };
  const first = await world.send("postQuest", post);
  const { questId } = first.data as { questId: string };
  const saved = await world.db.extraWork.findUniqueOrThrow({ where: { id: fromExtraWorkId } });
  assert.deepEqual([saved.status, saved.newQuestId], ["posted_as_new", questId]);
  assert.deepEqual(await world.send("postQuest", post), first);

  const before = await world.db.quest.count();
  const second = { ...post, postKey: randomUUID() };
  assert.equal(await world.outcome("postQuest", second), "extra_work_not_open");
  assert.equal(await world.db.quest.count(), before);
  const { extraWork } = await load(world, "loadMyPost", { questId: saved.questId });
  assert.equal(extraWork[0]?.status, "posted_as_new");
});

await postingTest("only the poster's own denied ask can become a quest", async (world) => {
  const { db, sam } = world;
  const fromExtraWorkId = await deniedAsk(world);
  await world.verify(sam);
  const before = await db.quest.count();
  const post = (id: string, as = world.pat) =>
    world.outcome("postQuest", { postKey: randomUUID(), quest: paidJob, fromExtraWorkId: id }, as);
  assert.equal(await post(fromExtraWorkId, sam), "extra_work_not_open");
  assert.equal(await post(randomUUID()), "extra_work_not_open");
  for (const status of ["pending", "accepted"] as const) {
    await db.extraWork.update({ where: { id: fromExtraWorkId }, data: { status } });
    assert.equal(await post(fromExtraWorkId), "extra_work_not_open", status);
  }
  assert.equal(await db.quest.count(), before);
});

await raceTest("a denied ask posted twice at the same moment makes one quest", async (world) => {
  const fromExtraWorkId = await deniedAsk(world);
  const before = await world.db.quest.count();
  const post = () =>
    world.outcome("postQuest", { postKey: randomUUID(), quest: paidJob, fromExtraWorkId });
  const answers = await Promise.all([post(), post(), post()]);
  assert.deepEqual(answers.toSorted(), ["extra_work_not_open", "extra_work_not_open", "ok"]);
  assert.equal(await world.db.quest.count(), before + 1);
});
