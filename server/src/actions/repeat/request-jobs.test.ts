// Leaves requests unfinished, the way a lost phone does, and lets the timed jobs deal with them.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test, type TestContext } from "node:test";

import * as settings from "@questing/shared/actions/settings";

import { withTestDatabase } from "../../../../tests/database.ts";
import { runJobs } from "../../jobs/run-jobs.ts";
import { registerActions } from "../handlers.ts";
import { requestJobs } from "./request-jobs.ts";
import { sendTap } from "./send-tap.ts";

const rake = { name: "Rake" };
const added = { ok: true, data: rake };
const start = new Date("2027-01-04T19:00:00Z");
const tapped = "2027-01-04T18:30:00.000Z";
const minute = 60_000;
const day = 24 * 60 * minute;

type World = ReturnType<typeof makeWorld>;

function jobTest(name: string, run: (world: World) => Promise<void>) {
  return test(name, { timeout: 60_000 }, (t) =>
    withTestDatabase((fixture) => run(makeWorld(fixture, t))),
  );
}

function makeWorld(
  { db, poster, worker }: Parameters<Parameters<typeof withTestDatabase>[0]>[0],
  t: TestContext,
) {
  const errors = t.mock.method(console, "error", () => undefined);
  let now = start.getTime();
  const clock = () => new Date(now);
  let isUp = false;
  const calls: { key: string; name: string }[] = [];
  const saved: { person: string; happenedAt: Date; arrivedAt: Date }[] = [];
  const actions = registerActions(settings, {
    addTool: {
      who: "signed_in",
      kind: "write_outside",
      call: ({ name }, _person, { key }) => {
        calls.push({ key, name });
        return Promise.resolve(isUp ? { said: "yes", reference: key } : { said: "unclear" });
      },
      save: (input, { accountId }, _answer, { happenedAt, arrivedAt }) => {
        saved.push({ person: accountId, happenedAt, arrivedAt });
        return Promise.resolve({ ok: true, data: input });
      },
      undo: () => Promise.resolve("undone"),
    },
    removeTool: {
      who: "signed_in",
      kind: "write",
      run: (input) => Promise.resolve({ ok: true, data: input }),
    },
  });
  const findPerson = (token: string) =>
    Promise.resolve({
      accountId: token === "worker" ? worker.id : poster.id,
      sessionId: randomUUID(),
    });
  return {
    db,
    poster,
    worker,
    calls,
    saved,
    serviceIsUp: () => {
      isUp = true;
    },
    alarms: () =>
      errors.mock.calls
        .map((call) => String((call.arguments as unknown[])[0]))
        .filter((line) => line.startsWith("ALARM")),
    send: (id: string, { as = "poster", name = "addTool" } = {}) =>
      sendTap({ actions, findPerson, db, clock }, { name, input: rake, id, at: tapped, as }),
    /** Lets time pass, then runs the jobs as the host does. */
    runJobsAfter: (ms: number, known = actions) => {
      now += ms;
      return runJobs({ db, clock, kinds: requestJobs({ db, clock, actions: known }) });
    },
    answers: async () => (await db.actionRequest.findMany()).map(({ answer }) => answer),
  };
}

await jobTest("a request whose phone never came back is finished as itself", async (world) => {
  const id = randomUUID();
  assert.equal((await world.send(id, { as: "worker" })).code, "still_running");
  world.serviceIsUp();
  await world.runJobsAfter(5 * minute - 1);
  assert.deepEqual(world.saved, [], "The phone still had time to ask again");
  await world.runJobsAfter(minute);
  await world.runJobsAfter(minute);
  assert.deepEqual(world.saved, [
    { person: world.worker.id, happenedAt: new Date(tapped), arrivedAt: start },
  ]);
  // The same key as the phone's own try, so the service still does it once.
  const call = { key: `${world.worker.id}/${id}`, name: "Rake" };
  assert.deepEqual(world.calls, [call, call]);
  assert.deepEqual(await world.answers(), [added]);
  assert.deepEqual(await world.send(id, { as: "worker" }), added);
});

await jobTest("requests that can't be finished don't hold up the others", async (world) => {
  await world.send(randomUUID());
  // Twenty that waited longer: some with an input that no longer fits, some of a lost action.
  const broken = Array.from({ length: 20 }, (_, n) => ({
    accountId: world.poster.id,
    requestId: randomUUID(),
    action: n % 2 ? "addTool" : "lostAction",
    inputHash: "",
    input: { sent: { name: 5 } },
    createdAt: start,
    leaseId: randomUUID(),
    leaseUntil: new Date(start.getTime() - minute),
  }));
  await world.db.actionRequest.createMany({ data: broken });
  world.serviceIsUp();
  await world.runJobsAfter(6 * minute);
  assert.equal(world.saved.length, 0);
  await world.runJobsAfter(minute);
  assert.equal(world.saved.length, 1);
  assert.equal((await world.answers()).filter((answer) => answer === null).length, 20);
});

await jobTest("an alarm names each request unfinished for an hour, by its id", async (world) => {
  const id = randomUUID();
  await world.send(id);
  await world.send(randomUUID(), { name: "removeTool" });
  await world.runJobsAfter(59 * minute);
  assert.deepEqual(world.alarms(), []);
  await world.runJobsAfter(60 * minute);
  assert.deepEqual(world.alarms(), [
    `ALARM: addTool ${id} is unfinished since ${start.toISOString()}`,
  ]);
});

await jobTest("after 90 days only finished requests are deleted", async (world) => {
  const unfinished = randomUUID();
  await world.send(unfinished);
  await world.send(randomUUID(), { name: "removeTool" });
  // No action is known here, so nothing can finish the first one meanwhile.
  await world.runJobsAfter(90 * day - 1, {});
  assert.equal(await world.db.actionRequest.count(), 2);
  await world.runJobsAfter(day, {});
  const left = await world.db.actionRequest.findMany();
  assert.deepEqual(
    left.map(({ requestId }) => requestId),
    [unfinished],
  );
});
