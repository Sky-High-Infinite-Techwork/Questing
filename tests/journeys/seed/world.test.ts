// The test site adds the made-up people on every deploy, so adding them again must change nothing.
import assert from "node:assert/strict";
import { test } from "node:test";

import { withTestDatabase } from "../../database.ts";
import { type Database, people, quests, seedWorld } from "./world.ts";

function everything(db: Database) {
  return Promise.all([
    db.account.findMany({ orderBy: { id: "asc" } }),
    db.profile.findMany({ orderBy: { accountId: "asc" } }),
    db.quest.findMany({ orderBy: { id: "asc" } }),
  ]);
}

await test("adding the made-up world twice changes nothing", async () => {
  await withTestDatabase(async ({ db }) => {
    await clear(db);
    await seedWorld(db);
    const first = await everything(db);
    assert.deepEqual(
      first.map((rows) => rows.length),
      [4, 4, 2],
    );
    await seedWorld(db);
    assert.deepEqual(await everything(db), first);
  });
});

await test("adding it again keeps what a person changed or deleted", async () => {
  await withTestDatabase(async ({ db }) => {
    await clear(db);
    await seedWorld(db);
    await db.quest.update({ where: { id: quests.paid }, data: { status: "canceled" } });
    await db.profile.delete({ where: { accountId: people.lee.id } });
    await db.account.update({ where: { id: people.lee.id }, data: { deletedAt: new Date() } });
    const before = await everything(db);
    await seedWorld(db);
    assert.deepEqual(await everything(db), before);
  });
});

/** The shared test database starts with its own Pat and Sam, on the same made-up numbers. */
async function clear(db: Database) {
  await db.quest.deleteMany();
  await db.profile.deleteMany();
  await db.account.deleteMany();
}
