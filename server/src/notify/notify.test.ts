// Tells people about events, and checks who hears of them, how often, and what a push says.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";

import { withTestDatabase } from "../../../tests/database.ts";
import { runJobs } from "../jobs/run-jobs.ts";
import { notify, notifyJobs } from "./notify.ts";

const minute = 60_000;
const pushText = "Something changed on one of your quests.";

type Fixture = Parameters<Parameters<typeof withTestDatabase>[0]>[0];
type World = ReturnType<typeof makeWorld>;

function notifyTest(name: string, run: (world: World) => Promise<void>) {
  return test(name, { timeout: 60_000 }, (t) =>
    withTestDatabase((fixture) => run(makeWorld(fixture, t))),
  );
}

function makeWorld({ db, poster, worker, paid }: Fixture, t: TestContext) {
  t.mock.method(console, "error", () => undefined);
  const sent: { person: string; message: string }[] = [];
  let isDown = false;
  const push = {
    send: (person: string, message: string) => {
      if (isDown) return Promise.reject(new Error("The push service is down"));
      sent.push({ person, message });
      return Promise.resolve();
    },
  };
  return {
    db,
    poster,
    worker,
    sent,
    breakPush: (broken: boolean) => {
      isDown = broken;
    },
    hired: { questId: paid.id, kind: "hired", line: "Sam took your job", eventKey: "hired/1" },
    /** Notifications are saved with the real time, so this looks a little later than now. */
    runJobs: (options: { later?: number; push?: typeof push | undefined } = { push }) =>
      runJobs({
        db,
        kinds: notifyJobs(db, options.push),
        clock: () => new Date(Date.now() + minute + (options.later ?? 0)),
      }),
    push,
  };
}

await notifyTest("one event tells a person once, and pushes once", async (world) => {
  const { db, poster, sent, hired } = world;
  const tell = () => db.$transaction((tx) => notify(tx, { ...hired, accountId: poster.id }));
  await tell();
  await tell();
  await world.runJobs();
  await tell();
  await world.runJobs();
  const saved = await db.notification.findMany();
  assert.equal(saved.length, 1);
  assert.equal(saved[0]?.newestLine, "Sam took your job");
  assert.equal(saved[0].questId, hired.questId);
  assert.deepEqual(sent, [{ person: poster.id, message: pushText }]);
  assert.equal(await db.job.count(), 0);
});

await notifyTest("each person's push goes to them and nobody else", async (world) => {
  const { db, poster, worker, sent, hired } = world;
  await notify(db, { ...hired, accountId: poster.id });
  await world.runJobs();
  assert.deepEqual(sent, [{ person: poster.id, message: pushText }]);
  await notify(db, { ...hired, accountId: worker.id });
  await world.runJobs();
  assert.deepEqual(sent.slice(1), [{ person: worker.id, message: pushText }]);
  assert.equal(await db.notification.count({ where: { accountId: worker.id } }), 1);
});

await notifyTest("nobody hears of a change that was undone", async ({ db, poster, hired }) => {
  const undone = db.$transaction(async (tx) => {
    await notify(tx, { ...hired, accountId: poster.id });
    throw new Error("undone");
  });
  await assert.rejects(undone, /undone/);
  assert.equal(await db.notification.count(), 0);
  assert.equal(await db.job.count(), 0);
});

await notifyTest("a push that failed is sent later, unless they read it by then", async (world) => {
  const { db, poster, worker, sent, hired, push } = world;
  world.breakPush(true);
  await notify(db, { ...hired, accountId: poster.id });
  await notify(db, { ...hired, accountId: worker.id });
  await world.runJobs();
  assert.deepEqual(sent, []);
  await db.notification.updateMany({
    where: { accountId: poster.id },
    data: { readAt: new Date() },
  });
  world.breakPush(false);
  await world.runJobs({ later: 2 * minute, push });
  assert.deepEqual(sent, [{ person: worker.id, message: pushText }]);
  assert.equal(await db.job.count(), 0);
});

await notifyTest("without a push service, only the notification is left", async (world) => {
  const { db, poster, hired } = world;
  await notify(db, { ...hired, accountId: poster.id });
  await world.runJobs({ push: undefined });
  assert.equal(await db.notification.count(), 1);
  assert.equal(await db.job.count(), 0);
});
