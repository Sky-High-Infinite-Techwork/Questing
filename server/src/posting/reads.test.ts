// Loads the poster's own quests through the real entry point, on a real database.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import {
  type Data,
  favoritesFirst,
  helpRequest,
  hire,
  load,
  minute,
  offer,
  paidJob,
  picksPeople,
  postingTest,
  regularsOf,
  type SentQuest,
} from "../../../tests/posting.ts";

await postingTest(
  "a loaded post is exactly what was sent",
  async (world) => {
    await world.favor(world.pat, world.sam);
    const lee = await world.addPerson("Lee");
    await world.favor(world.pat, lee);
    const sent: SentQuest[] = [
      paidJob,
      helpRequest,
      { ...paidJob, payUnit: "hour", hiring: { mode: "apply", counterOffersAllowed: true } },
      { ...paidJob, repeats: "monthly", needsCheck: true, dontShowcase: true, tools: [] },
      { ...helpRequest, hiring: { mode: "first_come", claimRangeMinutes: 15 } },
      { ...paidJob, hiring: { mode: "first_come", claimRangeMinutes: null } },
      { ...paidJob, materials: "worker_buys", workerMaterialsAllowed: true },
      favoritesFirst(null),
      favoritesFirst(world.sam),
      regularsOf(lee, world.sam),
    ];
    for (const quest of sent) {
      const questId = await world.post(quest);
      assert.deepEqual((await load(world, "loadMyPost", { questId })).quest, quest);
    }
  },
  picksPeople,
);

await postingTest(
  "a loaded post names the people, the offers and the agreed pay",
  async (world) => {
    await world.favor(world.pat, world.sam);
    const questId = await world.post(favoritesFirst(world.sam));
    await offer(world, questId, 7500);
    const sam = { workerId: world.sam, firstName: "Sam" };
    const before = await load(world, "loadMyPost", { questId });
    assert.deepEqual([before.picked, before.waitingOffers], [[sam], 1]);
    assert.deepEqual([before.hired, before.hiredPay], [null, null]);

    await world.db.offer.updateMany({ data: { status: "hired" } });
    await hire(world, questId, "booked");
    const after = await load(world, "loadMyPost", { questId });
    assert.deepEqual([after.status, after.waitingOffers, after.hired], ["booked", 0, sam]);
    assert.deepEqual(after.hiredPay, { cents: 7500, unit: "job" });

    const claimed = await world.post(paidJob);
    await hire(world, claimed, "booked");
    const { hiredPay } = await load(world, "loadMyPost", { questId: claimed });
    assert.deepEqual(hiredPay, { cents: 6000, unit: "job" });
  },
  picksPeople,
);

await postingTest("extra work is listed newest first", async (world) => {
  const { db, sam } = world;
  const questId = await world.post(paidJob);
  for (const [day, description] of [
    [1, "First"],
    [3, "Third"],
    [2, "Second"],
  ] as const) {
    const createdAt = new Date(Date.UTC(2027, 0, day));
    await db.extraWork.create({
      data: { questId, workerId: sam, description, addedPayCents: 500, createdAt },
    });
  }
  const { extraWork } = await load(world, "loadMyPost", { questId });
  assert.deepEqual(
    extraWork.map(({ description }) => description),
    ["Third", "Second", "First"],
  );
  assert.deepEqual([extraWork[0]?.addedPayCents, extraWork[0]?.status], [500, "pending"]);
});

await postingTest(
  "a post still loads after its regulars or its repeat ended",
  async (world) => {
    const lee = await world.addPerson("Lee");
    await world.favor(world.pat, world.sam);
    await world.favor(world.pat, lee);
    const questId = await world.post(regularsOf(lee, world.sam));
    const endedAt = new Date();
    await world.db.regular.updateMany({ where: { workerId: lee }, data: { endedAt } });
    const one = await load(world, "loadMyPost", { questId });
    assert.deepEqual(one.picked, [{ workerId: world.sam, firstName: "Sam" }]);

    await world.db.regular.updateMany({ data: { endedAt } });
    await world.db.questRepeat.updateMany({ data: { endedAt } });
    const all = await load(world, "loadMyPost", { questId });
    assert.deepEqual(all.quest, regularsOf(lee, world.sam));
  },
  picksPeople,
);

await postingTest(
  "a post saved with a kind of work we no longer list still loads",
  async (world) => {
    const questId = await world.post(paidJob);
    await world.db.quest.update({ where: { id: questId }, data: { jobType: "Lamp lighting" } });
    assert.equal((await load(world, "loadMyPost", { questId })).quest.jobType, "Lamp lighting");
    assert.equal((await load(world, "loadQuest", { questId }, world.sam)).jobType, "Lamp lighting");
    const { posts } = await load(world, "listMyPosts", { show: "active", cursor: null });
    assert.equal(posts[0]?.jobType, "Lamp lighting");
  },
);

await postingTest(
  "a card in the list shows what the poster needs",
  async (world) => {
    await world.favor(world.pat, world.sam);
    const questId = await world.post({ ...favoritesFirst(world.sam), repeats: "weekly" });
    await offer(world, questId);
    const { posts, nextCursor } = await load(world, "listMyPosts", {
      show: "active",
      cursor: null,
    });
    assert.equal(nextCursor, null);
    assert.deepEqual(posts[0], {
      questId,
      kind: "paid",
      status: "open",
      title: paidJob.title,
      jobType: paidJob.jobType,
      pay: { cents: 6000, unit: "job" },
      startsAt: paidJob.startsAt,
      endsAt: paidJob.endsAt,
      town: "Afton",
      hiringMode: "apply",
      repeats: "weekly",
      audience: "favorites_first",
      publicAt: "2027-01-04T22:00:00.000Z",
      pickedFirstName: "Sam",
      waitingOffers: 1,
      hiredFirstName: null,
      hiredPay: null,
      endedBecause: null,
    });
  },
  picksPeople,
);

await postingTest("the list comes in pages, newest first, with each post once", async (world) => {
  const { db, pat } = world;
  await db.quest.deleteMany();
  const ids: string[] = [];
  for (let made = 0; made < 45; made += 1) {
    ids.unshift(await world.post(helpRequest));
    // Some land on the same moment, where only the id can keep them in order.
    if (made % 3 === 0) world.pass(minute);
  }
  const shown: string[] = [];
  let cursor: string | null = null;
  const lengths: number[] = [];
  do {
    const page: Data<"listMyPosts"> = await load(world, "listMyPosts", { show: "active", cursor });
    shown.push(...page.posts.map(({ questId }) => questId));
    lengths.push(page.posts.length);
    cursor = page.nextCursor;
    // The post the first page ended with finishes before the next page is asked for.
    if (lengths.length === 1) {
      await db.quest.update({ where: { id: shown.at(-1) ?? "" }, data: { status: "done" } });
    }
  } while (cursor !== null);
  assert.deepEqual(lengths, [20, 20, 5]);
  assert.deepEqual(shown.toSorted(), ids.toSorted());
  const rows = await db.quest.findMany({ where: { posterId: pat } });
  const made = shown.map((id) => rows.find((row) => row.id === id)?.createdAt.getTime() ?? 0);
  assert.deepEqual(
    made,
    made.toSorted((a, b) => b - a),
  );
});

await postingTest("done and canceled posts are in the finished list only", async (world) => {
  const { db } = world;
  await db.quest.deleteMany();
  const active = ["open", "private", "booked", "on_the_way", "working", "proof_sent"] as const;
  const statuses = [...active, "fix_asked", "dispute", "done", "canceled"] as const;
  for (const status of statuses) {
    await db.quest.update({ where: { id: await world.post(paidJob) }, data: { status } });
  }
  const shown = async (show: string) =>
    (await load(world, "listMyPosts", { show, cursor: null })).posts.map((post) => post.status);
  assert.deepEqual((await shown("active")).toSorted(), statuses.slice(0, 8).toSorted());
  assert.deepEqual((await shown("finished")).toSorted(), ["canceled", "done"]);
  assert.deepEqual(
    (await load(world, "listMyPosts", { show: "active", cursor: null }, world.sam)).posts,
    [],
  );
});

await postingTest(
  "a cursor works only for the person and the list it was made for",
  async (world) => {
    const questId = await world.post(paidJob);
    const ask = (show: string, cursor: string, as = world.pat) =>
      world.outcome("listMyPosts", { show, cursor }, as);
    assert.equal(await ask("active", `active:${questId}`), "ok");
    assert.equal(await ask("finished", `active:${questId}`), "bad_input");
    assert.equal(await ask("active", `active:${questId}`, world.sam), "bad_input");
    for (const made of ["active", "active:", "active:7", `active:${randomUUID()}`, questId, "'"]) {
      assert.equal(await ask("active", made), "bad_input", made);
    }
  },
);

await postingTest("someone else's post looks the same as one that never was", async (world) => {
  const questId = await world.post(paidJob);
  const theirs = await world.send("loadMyPost", { questId }, world.sam);
  const missing = await world.send("loadMyPost", { questId: randomUUID() }, world.sam);
  assert.equal(theirs.code, "not_found");
  assert.deepEqual(theirs, missing);
  await world.db.quest.update({ where: { id: questId }, data: { status: "private" } });
  assert.deepEqual(await world.send("loadQuest", { questId }, world.sam), missing);
  assert.deepEqual(await world.send("loadQuest", { questId: randomUUID() }), missing);
});
