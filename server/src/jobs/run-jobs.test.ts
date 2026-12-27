// Runs jobs with a clock the test moves, and checks when each one runs, waits, stops or goes away.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";

import { withTestDatabase } from "../../../tests/database.ts";
import type { PrismaClient } from "../../prisma/generated/client.ts";
import { answerHost } from "./answer-host.ts";
import { type JobKind, runJobs } from "./run-jobs.ts";
import { schedule, unschedule } from "./schedule.ts";

const minute = 60_000;
const start = new Date("2027-01-04T19:00:00Z");

type World = ReturnType<typeof makeWorld>;

function jobTest(name: string, run: (world: World) => Promise<void>) {
  return test(name, { timeout: 60_000 }, (t) =>
    withTestDatabase(({ db }) => run(makeWorld(db, t))),
  );
}

function makeWorld(db: PrismaClient, t: TestContext) {
  let now = start.getTime();
  const clock = () => new Date(now);
  const ran: string[] = [];
  const logged: string[] = [];
  t.mock.method(console, "error", (line: string) => logged.push(line));
  let work: JobKind["run"] = () => Promise.resolve();
  const run: JobKind["run"] = (key) => {
    ran.push(key);
    return work(key);
  };
  return {
    db,
    ran,
    logged,
    clock,
    does: (next: typeof work) => {
      work = next;
    },
    pass: (ms: number) => {
      now += ms;
    },
    plan: (key: string, runAt = clock()) =>
      db.$transaction((tx) => schedule(tx, { kind: "test", key, runAt })),
    call: (every?: number) =>
      runJobs({ db, clock, kinds: { test: { run, ...(every !== undefined && { every }) } } }),
    left: () => db.job.findMany({ orderBy: { runAt: "asc" } }),
  };
}

const fail = () => Promise.reject(new Error("Pat's private address"));

await jobTest(
  "a job waits for its time, runs once and is gone",
  async ({ plan, call, pass, ran, left }) => {
    await plan("a", new Date(start.getTime() + minute));
    await call();
    assert.deepEqual(ran, []);
    pass(minute);
    await call();
    await call();
    assert.deepEqual(ran, ["a"]);
    assert.deepEqual(await left(), []);
  },
);

await jobTest("a job is saved only if the change it belongs to is", async ({ db, clock, left }) => {
  const undone = db.$transaction(async (tx) => {
    await schedule(tx, { kind: "test", key: "a", runAt: clock() });
    throw new Error("undone");
  });
  await assert.rejects(undone, /undone/);
  assert.deepEqual(await left(), []);
});

await jobTest("scheduling again moves a job, and unscheduling stops it", async (world) => {
  const { db, plan, call, pass, ran } = world;
  await plan("moved");
  await plan("moved", new Date(start.getTime() + minute));
  await plan("stopped");
  await unschedule(db, { kind: "test", key: "stopped" });
  await call();
  assert.deepEqual(ran, []);
  pass(minute);
  await call();
  assert.deepEqual(ran, ["moved"]);
  await plan("moved");
  await call();
  assert.deepEqual(ran, ["moved", "moved"], "a finished one can be scheduled again");
});

await jobTest("a failing job waits longer each time, then stops for good", async (world) => {
  const { plan, call, pass, does, ran, left, logged } = world;
  does(fail);
  await plan("a");
  await call();
  for (const [tries, minutes] of [1, 5, 30, 120, 720].entries()) {
    pass(minutes * minute - 1);
    await call();
    assert.equal(ran.length, tries + 1, `not before ${String(minutes)} minutes`);
    pass(1);
    await call();
    assert.equal(ran.length, tries + 2);
  }
  const [job] = await left();
  assert.ok(job?.stuckAt);
  assert.equal(logged.at(-1), `Job test ${job.id} is stuck and won't be tried again`);
  assert.doesNotMatch(logged.join(), /private/);
  pass(30 * 24 * 60 * minute);
  await call();
  assert.equal(ran.length, 6);

  does(() => Promise.resolve());
  await plan("a");
  await call();
  assert.equal(ran.length, 7, "scheduling it again starts it over");
  assert.deepEqual(await left(), []);
});

await jobTest(
  "a failing job doesn't hold up the others",
  async ({ plan, call, does, ran, left }) => {
    does((key) => (key === "bad" ? fail() : Promise.resolve()));
    await plan("bad");
    for (let n = 0; n < 12; n += 1) await plan(`good ${String(n)}`);
    await call();
    assert.equal(ran.length, 13);
    assert.deepEqual(
      (await left()).map(({ key }) => key),
      ["bad"],
    );
  },
);

await jobTest("a run holds its job for 5 minutes, then another may take it", async (world) => {
  const { plan, call, pass, does, ran, left } = world;
  let finish = () => {};
  const hanging = new Promise<void>((resolve) => (finish = resolve));
  does(() => (ran.length === 1 ? hanging : Promise.resolve()));
  await plan("a");
  const first = call();
  while (ran.length === 0) await new Promise(setImmediate);
  pass(5 * minute - 1);
  await call();
  assert.equal(ran.length, 1);
  pass(1);
  does(fail);
  await call();
  assert.equal(ran.length, 2);
  finish();
  await first;
  assert.equal((await left()).length, 1, "the late first run can't end the job of the second");
});

for (const [how, work] of [
  ["works", () => Promise.resolve()],
  ["fails", fail],
] as const) {
  await jobTest(`a job scheduled again while it runs goes again, when it ${how}`, async (world) => {
    const { plan, call, pass, does, ran, left } = world;
    does(async () => {
      if (ran.length === 1) await plan("a", new Date(start.getTime() + 3 * minute));
      return work();
    });
    await plan("a");
    await call();
    const [job] = await left();
    assert.deepEqual(job?.runAt, new Date(start.getTime() + 3 * minute));
    pass(3 * minute);
    await call();
    assert.equal(ran.length, 2);
  });
}

await jobTest("a job that keeps crashing the server stops too", async (world) => {
  const { db, clock, plan, call, ran, left, logged } = world;
  await plan("a");
  const leaseId = "7f0f6f0e-3f63-4a55-9f7c-0a6b2e6f1a11";
  await db.job.updateMany({ data: { attempts: 6, leaseId, leaseUntil: clock() } });
  await call();
  assert.deepEqual(ran, []);
  assert.ok((await left())[0]?.stuckAt);
  assert.match(logged.join(), /is stuck/);
});

await jobTest("a repeating job runs at its pace, and failing never stops it", async (world) => {
  const { call, pass, does, ran, left } = world;
  does(fail);
  for (let n = 1; n <= 10; n += 1) {
    await call(10 * minute);
    await call(10 * minute);
    assert.equal(ran.length, n);
    pass(10 * minute);
  }
  assert.equal((await left()).length, 1);
});

await jobTest("a job this server doesn't know is left for one that does", async (world) => {
  const { db, clock, call, left } = world;
  await schedule(db, { kind: "newer", key: "a", runAt: clock() });
  await call();
  assert.equal((await left())[0]?.attempts, 0);
});

await jobTest("jobs run only for a call with the key", async ({ db, clock, plan, ran }) => {
  const kinds = { test: { run: (key: string) => Promise.resolve(void ran.push(key)) } };
  const call = async (jobsKey: string | undefined, sent?: string) => {
    const headers = sent === undefined ? undefined : { Authorization: `Bearer ${sent}` };
    const request = new Request("https://questing.test/jobs/run", {
      method: "POST",
      ...(headers && { headers }),
    });
    return (await answerHost(request, { db, clock, kinds, jobsKey })).status;
  };
  await plan("a");
  assert.equal(await call(undefined, "secret"), 404);
  assert.equal(await call("", "secret"), 404);
  assert.equal(await call("secret"), 404);
  assert.equal(await call("secret", "wrong"), 404);
  assert.deepEqual(ran, []);
  assert.equal(await call("secret", "secret"), 204);
  assert.deepEqual(ran, ["a"]);
});
