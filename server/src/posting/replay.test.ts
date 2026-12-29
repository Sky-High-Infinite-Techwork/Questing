// Retry the original phone request through the dispatcher after the job has moved on.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { actionHeaders } from "@questing/shared/action";

import { hire, minute, paidJob, postingTest, type World } from "../../../tests/posting.ts";

function tap(world: World, name: string, input: object) {
  const headers = world.newRequest();
  const send = () => world.send(name, input, world.pat, headers);
  const where = { accountId: world.pat, requestId: headers[actionHeaders.requestId] };
  return async () => {
    const answer = await send();
    const rows = await world.db.actionRequest.findMany({ where, select: { answer: true } });
    assert.deepEqual(rows, [{ answer }]);
    return answer;
  };
}

await postingTest(
  "retrying edit A after B returns A's answer and leaves B intact",
  async (world) => {
    const questId = await world.post(paidJob);
    const first = { questId, quest: { ...paidJob, title: "Rake the leaves" } };
    const second = { questId, quest: { ...paidJob, title: "Bag the leaves" } };
    const editA = tap(world, "editQuest", first);
    const answer = await editA();
    assert.ok(answer.ok);
    world.pass(minute);
    assert.ok((await tap(world, "editQuest", second)()).ok);
    world.pass(minute);
    assert.deepEqual(await editA(), answer);
    const saved = await world.db.quest.findUniqueOrThrow({ where: { id: questId } });
    assert.equal(saved.title, second.quest.title);
    assert.equal(await world.db.actionRequest.count({ where: { action: "editQuest" } }), 2);
    assert.equal(await world.outcome("editQuest", first), "ok");
    assert.equal(
      (await world.db.quest.findUniqueOrThrow({ where: { id: questId } })).title,
      first.quest.title,
    );
  },
);

await postingTest("a post retry returns the original status even after hiring", async (world) => {
  const postKey = randomUUID();
  const post = tap(world, "postQuest", { postKey, quest: paidJob });
  const answer = await post();
  assert.ok(answer.ok);
  const { id } = await world.db.quest.findFirstOrThrow({ where: { postKey } });
  await hire(world, id, "booked");
  world.pass(minute);
  assert.deepEqual(await post(), answer);
  assert.equal(await world.db.quest.count({ where: { postKey } }), 1);
});

await postingTest("a retry after the worker answers does not ask again", async (world) => {
  const questId = await world.post(paidJob);
  await hire(world, questId, "booked");
  const ask = tap(world, "addExtraWork", {
    questId,
    description: "Trim the hedge",
    addedPayCents: 2000,
  });
  const answer = await ask();
  assert.ok(answer.ok);
  const { id } = await world.db.extraWork.findFirstOrThrow();
  await world.db.extraWork.update({ where: { id }, data: { status: "denied" } });
  world.pass(minute);
  assert.deepEqual(await ask(), answer);
  assert.deepEqual(await world.db.extraWork.findMany({ select: { id: true, status: true } }), [
    { id, status: "denied" },
  ]);
});

await postingTest("a refusal sticks to the request id, not the post key", async (world) => {
  const input = { postKey: randomUUID(), quest: paidJob };
  await world.db.profile.update({ where: { accountId: world.pat }, data: { idVerifiedAt: null } });
  const post = tap(world, "postQuest", input);
  const refusal = await post();
  assert.equal(refusal.code, "id_not_verified");
  await world.verify(world.pat);
  assert.deepEqual(await post(), refusal);
  assert.equal(await world.db.quest.count({ where: { postKey: input.postKey } }), 0);
  assert.equal(await world.outcome("postQuest", input), "ok");
});

await postingTest(
  "posting waits for a database slower than Prisma's five second default",
  async (world) => {
    await world.db.$executeRaw`CREATE FUNCTION slow_post() RETURNS trigger AS $$
    BEGIN PERFORM pg_sleep(5.5); RETURN NEW; END;
    $$ LANGUAGE plpgsql`;
    await world.db.$executeRaw`CREATE TRIGGER slow_post BEFORE INSERT ON "Quest"
    FOR EACH ROW EXECUTE FUNCTION slow_post()`;
    const postKey = randomUUID();
    const post = tap(world, "postQuest", { postKey, quest: paidJob });
    assert.ok((await post()).ok);
    assert.equal(await world.db.quest.count({ where: { postKey } }), 1);
  },
);
