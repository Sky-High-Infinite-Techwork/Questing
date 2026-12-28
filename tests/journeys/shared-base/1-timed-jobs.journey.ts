// Several servers run the same jobs at once on a real database, and each job still runs once.
import assert from "node:assert/strict";

import { connectDatabase } from "../../../server/prisma/client.ts";
import { runJobs } from "../../../server/src/jobs/run-jobs.ts";
import { schedule } from "../../../server/src/jobs/schedule.ts";
import { serverJourney } from "../server-journey.ts";
import { jobsKey } from "../world.ts";

await serverJourney("three servers never run one job twice", async ({ databaseUrl }) => {
  const servers = [1, 2, 3].map(() => connectDatabase(databaseUrl, 6));
  const [first] = servers;
  assert.ok(first);
  try {
    const keys = Array.from({ length: 150 }, (_, n) => `job ${String(n)}`);
    const now = new Date();
    await Promise.all(keys.map((key) => schedule(first, { kind: "test", key, runAt: now })));
    const soon = new Date(now.getTime() + 60_000);
    await schedule(first, { kind: "test", key: "not yet", runAt: soon });

    const ran = servers.map((): string[] => []);
    const run = (mine: string[]) => (key: string) => {
      mine.push(key);
      return new Promise<void>((resolve) => setTimeout(resolve, 5));
    };
    await Promise.all(
      servers.map((db, n) =>
        runJobs({ db, clock: () => now, kinds: { test: { run: run(ran[n] ?? []) } } }),
      ),
    );
    assert.deepEqual(ran.flat().sort(), keys.sort());
    assert.ok(
      ran.every((mine) => mine.length > 0),
      "every server took some",
    );
    assert.deepEqual(await first.job.findMany({ select: { key: true } }), [{ key: "not yet" }]);
  } finally {
    await Promise.all(servers.map((db) => db.$disconnect()));
  }
});

await serverJourney("the host needs the key to run jobs", async ({ serverUrl }) => {
  const call = async (key: string) => {
    const headers = { Authorization: `Bearer ${key}` };
    return (await fetch(`${serverUrl}/jobs/run`, { method: "POST", headers })).status;
  };
  assert.equal(await call("wrong"), 404);
  assert.equal(await call(jobsKey), 204);
});
