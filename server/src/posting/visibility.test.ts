// Checks who may see a quest and its address, one test for each line of the rule.
import assert from "node:assert/strict";

import {
  favoritesFirst,
  hire,
  hour,
  load,
  offer,
  paidJob,
  picksPeople,
  postingTest,
  regularsOf,
  type SentQuest,
  type World,
} from "../../../tests/posting.ts";

const seenBy = async (world: World, questId: string, who: string) =>
  (await world.outcome("loadQuest", { questId }, who)) === "ok";

await postingTest(
  "a neighbor sees the quest, with only the town and a rough spot",
  async (world) => {
    const questId = await world.post({ ...paidJob, needsCheck: true });
    const { place, audience: _audience, payCents: _cents, payUnit: _unit, ...fields } = paidJob;
    const answer = await load(world, "loadQuest", { questId }, world.sam);
    assert.deepEqual(answer, {
      ...fields,
      needsCheck: true,
      questId,
      status: "open",
      pay: { cents: 6000, unit: "job" },
      town: "Afton",
      roughSpot: { latitude: 42.73, longitude: -110.93 },
      exactPlace: null,
      posterId: world.pat,
      posterFirstName: "Pat",
      posterIdVerified: true,
    });
    assert.doesNotMatch(JSON.stringify(answer), new RegExp(`${place.address}|42\\.725|110\\.932`));
  },
);

await postingTest(
  "the address goes to the poster, and the hired worker until it's over",
  async (world) => {
    const lee = await world.addPerson("Lee");
    const questId = await world.post(paidJob);
    await offer(world, questId);
    const place = async (as: string) =>
      (await load(world, "loadQuest", { questId }, as)).exactPlace;
    assert.deepEqual(await place(world.pat), paidJob.place);
    assert.equal(await place(world.sam), null);

    await hire(world, questId, "booked");
    assert.deepEqual(await place(world.sam), paidJob.place);
    assert.equal(await seenBy(world, questId, lee), false);
    for (const status of ["done", "canceled"] as const) {
      await hire(world, questId, status);
      const answer = await load(world, "loadQuest", { questId }, world.sam);
      assert.equal(answer.exactPlace, null);
      assert.doesNotMatch(JSON.stringify(answer), /1 Test Street|42\.725|110\.932/);
      assert.deepEqual(await place(world.pat), paidJob.place);
    }
  },
);

await postingTest(
  "a quest is hidden once its end time passes, but not from its poster",
  async (world) => {
    const questId = await world.post(paidJob);
    world.pass(24 * hour - 1);
    assert.equal(await seenBy(world, questId, world.sam), true);
    world.pass(1);
    assert.equal(await seenBy(world, questId, world.sam), false);
    assert.equal(await seenBy(world, questId, world.pat), true);
  },
);

await postingTest(
  "a block either way hides a quest, even from someone who offered",
  async (world) => {
    const { db, pat, sam } = world;
    const questId = await world.post(paidJob);
    for (const hasOffered of [false, true]) {
      if (hasOffered) await offer(world, questId);
      for (const [blocker, blocked] of [
        [pat, sam],
        [sam, pat],
      ] as const) {
        assert.equal(await seenBy(world, questId, sam), true);
        await world.block(blocker, blocked);
        assert.equal(await seenBy(world, questId, sam), false);
        assert.equal(await seenBy(world, questId, pat), true);
        await db.blockedPerson.deleteMany();
      }
    }
  },
);

await postingTest(
  "a deleted poster's quest is hidden, but not from the worker they hired",
  async (world) => {
    const lee = await world.addPerson("Lee");
    const questId = await world.post(paidJob);
    await world.deleteAccount(world.pat);
    assert.equal(await seenBy(world, questId, lee), false);
    await hire(world, questId, "done");
    const { posterFirstName, posterIdVerified } = await load(
      world,
      "loadQuest",
      { questId },
      world.sam,
    );
    assert.deepEqual([posterFirstName, posterIdVerified], ["Someone", false]);
  },
);

await postingTest("someone with a waiting offer keeps seeing a private quest", async (world) => {
  const lee = await world.addPerson("Lee");
  const questId = await world.post(paidJob);
  await offer(world, questId);
  await world.db.quest.update({ where: { id: questId }, data: { status: "private" } });
  assert.equal(await seenBy(world, questId, world.sam), true);
  assert.equal(await seenBy(world, questId, lee), false);
  await world.db.offer.updateMany({ data: { status: "withdrawn" } });
  assert.equal(await seenBy(world, questId, world.sam), false);
});

await postingTest(
  "favorites see it first, and everyone from the minute the wait ends",
  async (world) => {
    const lee = await world.addPerson("Lee");
    await world.favor(world.pat, world.sam);
    await world.favor(lee, world.pat);
    const questId = await world.post(favoritesFirst(null));
    assert.equal(await seenBy(world, questId, world.sam), true);
    assert.equal(await seenBy(world, questId, lee), false);
    world.pass(3 * hour - 1);
    assert.equal(await seenBy(world, questId, lee), false);
    world.pass(1);
    assert.equal(await seenBy(world, questId, lee), true);
  },
  picksPeople,
);

await postingTest(
  "when one person is picked, other favorites wait too",
  async (world) => {
    const lee = await world.addPerson("Lee");
    await world.favor(world.pat, world.sam);
    await world.favor(world.pat, lee);
    const questId = await world.post(favoritesFirst(world.sam));
    assert.equal(await seenBy(world, questId, world.sam), true);
    assert.equal(await seenBy(world, questId, lee), false);
    world.pass(3 * hour);
    assert.equal(await seenBy(world, questId, lee), true);
  },
  picksPeople,
);

await postingTest(
  "a regular job shows only to its current regulars",
  async (world) => {
    const lee = await world.addPerson("Lee");
    const max = await world.addPerson("Max");
    for (const id of [world.sam, lee, max]) await world.favor(world.pat, id);
    const questId = await world.post(regularsOf(world.sam, lee));
    assert.equal(await seenBy(world, questId, world.sam), true);
    assert.equal(await seenBy(world, questId, lee), true);
    assert.equal(await seenBy(world, questId, max), false);
    await world.db.regular.updateMany({ where: { workerId: lee }, data: { endedAt: new Date() } });
    assert.equal(await seenBy(world, questId, lee), false);
  },
  picksPeople,
);

await postingTest(
  "a head start set by an edit counts from that edit",
  async (world) => {
    const { pat, sam } = world;
    const [lee, stranger] = [await world.addPerson("Lee"), await world.addPerson("Ana")];
    await world.favor(pat, sam);
    await world.favor(pat, lee);
    const later = { startsAt: "2027-02-05T16:00:00.000Z", endsAt: "2027-02-05T19:00:00.000Z" };
    const questId = await world.post({ ...paidJob, ...later });
    const offerer = await world.addPerson("Max");
    await offer({ ...world, sam: offerer }, questId);
    const edit = async (quest: SentQuest) => {
      const { ok, code } = await world.send("editQuest", {
        questId,
        quest: { ...quest, ...later },
      });
      assert.ok(ok, code);
    };
    const whoSees = async () => ({
      favorites: [await seenBy(world, questId, sam), await seenBy(world, questId, lee)],
      stranger: await seenBy(world, questId, stranger),
      offerer: await seenBy(world, questId, offerer),
    });
    const everyone = { favorites: [true, true], stranger: true, offerer: true };
    const publicAt = async () => {
      const { posts } = await load(world, "listMyPosts", { show: "active", cursor: null });
      return posts.find((post) => post.questId === questId)?.publicAt;
    };

    world.pass(10 * 24 * hour);
    assert.deepEqual(await whoSees(), everyone);

    await edit(favoritesFirst(null));
    assert.deepEqual(await whoSees(), { ...everyone, stranger: false });
    assert.equal(await publicAt(), "2027-01-14T22:00:00.000Z");

    // A change to anything else leaves the head start alone.
    world.pass(hour);
    await edit({ ...favoritesFirst(null), payCents: 9000 });
    assert.equal(await publicAt(), "2027-01-14T22:00:00.000Z");
    world.pass(2 * hour - 1);
    assert.equal((await whoSees()).stranger, false);
    world.pass(1);
    assert.deepEqual(await whoSees(), everyone);

    // Picking one person starts it again, and so does a new length.
    await edit(favoritesFirst(sam));
    assert.deepEqual(await whoSees(), { ...everyone, favorites: [true, false], stranger: false });
    assert.equal(await publicAt(), "2027-01-15T01:00:00.000Z");
    world.pass(hour);
    await edit({
      ...paidJob,
      audience: { kind: "favorites_first", headStartHours: 1, workerId: sam },
    });
    assert.equal(await publicAt(), "2027-01-15T00:00:00.000Z");

    await edit(paidJob);
    assert.deepEqual(await whoSees(), everyone);
    assert.equal(await publicAt(), null);
  },
  picksPeople,
);
