// The test site from an empty database to its second round of data, and every setting it must refuse.
import assert from "node:assert/strict";
import { test } from "node:test";

import { connectDatabase } from "../../../server/prisma/client.ts";
import { startPostgres } from "../postgres.ts";
import { type Database, people, quests } from "../seed/world.ts";
import { waitUntil } from "../wait.ts";
import { deploy, hostSettings, type Settings, withSite } from "./setup.ts";

// Built from pieces, so no scanner mistakes it for a real key.
const livePaymentKey = ["sk", "live", "madeUp"].join("_");

await test("the test site deploys, restarts, starts over once, and refuses unsafe settings", async () => {
  const postgres = await startPostgres();
  const db = connectDatabase(postgres.url);
  const settings = hostSettings(postgres.url);
  const deployWith = (changes: Settings, buildWorks = true) =>
    deploy({ ...settings, ...changes }, { buildWorks });
  const refusesToDeploy = async (reason: RegExp, changes: Settings, buildWorks = true) => {
    const before = await everything(db);
    const { ok, log } = deployWith(changes, buildWorks);
    assert.equal(ok, false, log);
    assert.match(log, reason);
    assert.deepEqual(await everything(db), before, "a refused deploy changed the database");
  };

  try {
    await refusesToDeploy(/only for a test site/, { QUESTING_SITE: "live" });
    await refusesToDeploy(/stand-in: built/, {}, false);
    assert.deepEqual(await everything(db), [], "the database is still empty");

    works(deployWith({}));
    assert.equal(await db.account.count(), Object.keys(people).length);
    // Work for much later. Nothing in this journey may run, change or drop it.
    const later = { kind: "later", key: "later" };
    const waiting = await db.job.create({ data: { ...later, runAt: new Date("2100-01-01") } });
    const first = await everything(db);
    works(deployWith({}));
    assert.deepEqual(await everything(db), first, "deploying again changes nothing");

    await db.quest.update({ where: { id: quests.paid }, data: { status: "canceled" } });
    // The stand-in keeps files for 7 days, so only timed work takes this one away.
    const oldFile = { key: "old", linkSecret: new Uint8Array(32), contentType: "image/jpeg" };
    const changed = await everything(db, "Job");
    for (const start of ["first", "again"]) {
      await db.job.deleteMany({ where: { NOT: later } });
      await db.standInFile.create({ data: { ...oldFile, createdAt: new Date("2026-01-01") } });
      await withSite(settings, async (url) => {
        const { commit } = (await (await fetch(`${url}/build`)).json()) as { commit: string };
        assert.equal(commit, settings.RENDER_GIT_COMMIT, `the ${start} start`);
        await waitUntil("the timed work", 30_000, async () => !(await db.standInFile.count()));
      });
    }
    // The timed work writes its own jobs while the site runs, so only the one for later is compared.
    assert.deepEqual(await everything(db, "Job"), changed, "a restart keeps the data");
    assert.deepEqual(await db.job.findMany({ where: later }), [waiting], "a restart keeps jobs");

    for (const [reason, changes] of [
      [/no real service for/, { QUESTING_SITE: "live" }],
      [/Set QUESTING_SITE/, { QUESTING_SITE: "" }],
      [/QUESTING_FLAGS has a name/, { QUESTING_FLAGS: "video, vidoe" }],
      [/must be a folder or an https/, { QUESTING_MAP_SOURCE: "http://maps.test" }],
      [/PAYMENTS_KEY holds a live key/, { PAYMENTS_KEY: livePaymentKey }],
    ] as const) {
      const starting = withSite({ ...settings, ...changes }, () => Promise.resolve());
      await assert.rejects(starting, reason);
    }

    const newRound = { TEST_DATA_ROUND: "2" };
    await refusesToDeploy(/only for a test site/, { ...newRound, QUESTING_SITE: "live" });
    await refusesToDeploy(/holds a live key/, { ...newRound, PAYMENTS_KEY: livePaymentKey });
    await refusesToDeploy(/stand-in: built/, newRound, false);

    assert.equal(await paidQuest(db), "canceled");
    works(deployWith(newRound));
    assert.equal(await paidQuest(db), "open", "a new round starts the data over");

    await db.quest.update({ where: { id: quests.paid }, data: { status: "canceled" } });
    works(deployWith(newRound));
    assert.equal(await paidQuest(db), "canceled", "the same round wipes nothing");
  } finally {
    await db.$disconnect();
    postgres.stop();
  }
});

function works({ ok, log }: { ok: boolean; log: string }): void {
  assert.equal(ok, true, log);
}

async function paidQuest(db: Database): Promise<string | undefined> {
  return (await db.quest.findUnique({ where: { id: quests.paid } }))?.status;
}

/** Every table with every row, the test site's own and Prisma's included, but not the table `except`. */
function everything(db: Database, except = ""): Promise<{ name: string; rows: string }[]> {
  return db.$queryRaw`
    SELECT format('%I.%I', schemaname, tablename) AS name,
      query_to_xml(format('SELECT * FROM %I.%I', schemaname, tablename), true, false, '')::text AS rows
    FROM pg_tables WHERE schemaname NOT IN ('pg_catalog', 'information_schema')
      AND tablename <> ${except} ORDER BY name`;
}
