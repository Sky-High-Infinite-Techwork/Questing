import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

import { PGlite } from "@electric-sql/pglite";

const migrations = new URL("./migrations/", import.meta.url);

test("existing payments survive and a move reserves two cards of the poster until cleanup", async (t) => {
  const db = await PGlite.create();
  t.after(() => db.close());
  const owner = randomUUID();
  const other = randomUUID();
  const quest = randomUUID();
  const old = randomUUID();
  const next = randomUUID();
  const foreign = randomUUID();
  for (const name of readdirSync(migrations).sort()) {
    if (name.endsWith(".toml")) continue;
    if (name.endsWith("_saved_cards")) {
      await db.query('INSERT INTO "Account" (id) VALUES ($1), ($2)', [owner, other]);
      await db.query(
        `INSERT INTO "Quest" (id,"posterId","postKey",kind,title,"jobType","payCents","payUnit","startsAt",
        "endsAt",place,town,state,latitude,longitude,"hiringMode")
        VALUES ($1,$2,$3,'paid','Test','yard-work',100,'job','2030-01-01T10:00Z',
        '2030-01-01T12:00Z','Test','Afton','WY',42.7,-110.9,'apply')`,
        [quest, owner, randomUUID()],
      );
      await db.query(
        `INSERT INTO "Payment" (id,"questId",status,"laborCents")
        VALUES ($1,$2,'hold_placed',100)`,
        [randomUUID(), quest],
      );
    }
    await db.exec(readFileSync(new URL(name + "/migration.sql", migrations), "utf8"));
  }
  assert.deepEqual((await db.query('SELECT revision,"cardId" FROM "Payment"')).rows, [
    { revision: 0, cardId: null },
  ]);
  const save = (id: string, account: string, ref: string, main: boolean) =>
    db.query(
      `INSERT INTO "SavedCard"
    (id,"ownerId","providerRef",brand,"lastFour","expiryMonth","expiryYear","isMain")
    VALUES ($1,$2,$3,'Test','0001',1,2030,$4)`,
      [id, account, ref, main],
    );
  await save(old, owner, "test_old", true);
  await assert.rejects(save(next, owner, "test_old", false), { code: "23505" });
  await assert.rejects(save(next, owner, "test_new", true), { code: "23505" });
  await save(next, owner, "test_new", false);
  await save(foreign, other, "test_other", true);
  const select = (id: string, account: string | null) =>
    db.query('UPDATE "Payment" SET "cardId"=$1,"cardOwnerId"=$2', [id, account]);
  await assert.rejects(select(foreign, other), { code: "23503" });
  await assert.rejects(select(foreign, null), { code: "23514" });
  await select(old, owner);
  const move = (replacement: string) =>
    db.query(
      `INSERT INTO "CardMove"
    ("ownerId","requestId","questId",revision,"amountCents","oldCardId","newCardId","oldHoldId")
    VALUES ($1,$2,$3,0,100,$4,$5,'test_hold')`,
      [owner, randomUUID(), quest, old, replacement],
    );
  await assert.rejects(move(foreign), { code: "23503" });
  await assert.rejects(move(old), { code: "23514" });
  await move(next);
  await assert.rejects(move(next), { code: "23505" });
  await assert.rejects(db.exec(`UPDATE "CardMove" SET phase='release_old'`), { code: "23514" });
  const detach = (id: string) => db.query('DELETE FROM "SavedCard" WHERE id=$1', [id]);
  await assert.rejects(detach(next), { code: "23001" });
  await select(next, owner);
  await db.exec(`UPDATE "CardMove" SET phase='release_old',"newHoldId"='test_new_hold'`);
  await assert.rejects(detach(old), { code: "23001" });
  await db.query('DELETE FROM "CardMove" WHERE "questId"=$1', [quest]);
  await detach(old);
});
