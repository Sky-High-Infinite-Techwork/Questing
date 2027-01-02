// Checks what a paused or closed account can still do with posts, through the real entry point.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";

import {
  hire,
  makeAdmin,
  offer,
  paidJob,
  postingTest,
  raceTest,
  type World,
} from "../../../tests/posting.ts";

const newPost = () => ({ postKey: randomUUID(), quest: paidJob });
/** The fixture already gives Pat two quests. */
const countNew = async ({ db }: World) => (await db.quest.count()) - 2;

await postingTest("a paused person's post is refused and saves nothing", async (world) => {
  const admin = await makeAdmin(world);
  const sentBefore = newPost();
  const first = await world.send("postQuest", sentBefore);
  assert.equal(first.ok, true);

  await admin.pause();
  const refused = newPost();
  const answer = await world.send("postQuest", refused);
  assert.equal(answer.code, "account_paused");
  assert.equal(answer.message, "Your account is paused. Your account page says why.");
  assert.equal(await countNew(world), 1);
  assert.deepEqual(await world.send("postQuest", sentBefore), first, "It went up before the pause");

  await admin.open();
  assert.equal(await world.outcome("postQuest", refused), "ok");
});

await postingTest("a pause leaves the posts already up alone", async (world) => {
  const admin = await makeAdmin(world);
  const open = await world.post(paidJob);
  const booked = await world.post(paidJob);
  await hire(world, booked, "booked");
  await admin.pause();

  const edit = { questId: open, quest: { ...paidJob, payCents: 9000 } };
  assert.equal(await world.outcome("editQuest", edit), "ok");
  const ask = { questId: booked, description: "Fix the gate latch", addedPayCents: 2000 };
  assert.equal(await world.outcome("addExtraWork", ask), "ok");
  assert.equal(await world.outcome("loadQuest", { questId: open }, world.sam), "ok");
});

await postingTest("a closed or deleted person's open quest is hidden", async (world) => {
  const admin = await makeAdmin(world);
  const open = await world.post(paidJob);
  const booked = await world.post(paidJob);
  const max = await world.addPerson("Max");
  const lee = await world.addPerson("Lee");
  await offer({ ...world, sam: max }, open);
  await hire(world, booked, "booked");
  const seenBy = (questId: string, who: string) => world.outcome("loadQuest", { questId }, who);
  const whoSees = async () => ({
    stranger: await seenBy(open, lee),
    offerer: await seenBy(open, max),
    booked: await seenBy(booked, world.sam),
  });
  const everyone = { stranger: "ok", offerer: "ok", booked: "ok" };
  const onlyBooked = { stranger: "not_found", offerer: "not_found", booked: "ok" };

  assert.deepEqual(await whoSees(), everyone);
  await admin.close();
  assert.deepEqual(await whoSees(), onlyBooked);
  await admin.open();
  assert.deepEqual(await whoSees(), everyone);
  await world.deleteAccount(world.pat);
  const { stranger, offerer } = await whoSees();
  assert.deepEqual([stranger, offerer], ["not_found", "not_found"]);
});

await raceTest("a post that waits while the account closes never goes up", async (world) => {
  let waiting: Promise<string | undefined> | undefined;
  // The closing calls this with the account locked and the closing saved, but not yet finished.
  const admin = await makeAdmin(world, async () => {
    waiting = world.outcome("postQuest", newPost());
    await untilSomethingWaits(world);
  });
  await admin.close();
  assert.equal(await waiting, "account_closed");
  assert.equal(await countNew(world), 0);
});

/** A computer without Postgres has one connection, so there the post starts after the closing. */
async function untilSomethingWaits({ db }: World) {
  const start = Date.now();
  while (Date.now() - start < 4_000) {
    const [row] = await db.$queryRaw<{ stuck: number }[]>`
      SELECT count(*)::int AS stuck FROM pg_locks WHERE NOT granted`;
    if (row && row.stuck > 0) return;
    await setTimeout(10);
  }
  if (process.env.CI) throw new Error("The post never waited for the closing");
}
