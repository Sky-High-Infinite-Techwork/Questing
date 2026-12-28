// Both ledgers keep the promises in ledger.ts, and the one in the database lasts.
import assert from "node:assert/strict";
import { test } from "node:test";

import { withTestSite } from "../../../../tests/payments-ledger.ts";
import { startRound } from "../../../deploy/test/test-data.ts";
import type { Hold } from "../slots.ts";
import { createDatabaseLedger } from "./database-ledger.ts";
import { createMemoryLedger, type Ledger } from "./ledger.ts";

const held = (id: string, cents = 100): Hold => ({ id, cents, state: "held" });
const read = (ledger: Ledger, id: string) => ledger.change(id, (hold) => hold);

await withTestSite(async (db, connectAgain) => {
  const database = createDatabaseLedger(db);
  const memory = createMemoryLedger();
  const everyLedger: [string, Ledger, Ledger][] = [
    ["memory", memory, memory],
    ["database", database, createDatabaseLedger(connectAgain())],
  ];

  for (const [name, ledger, sameLedger] of everyLedger) {
    await test(`${name}: gives back what it saved, to the cent`, async () => {
      const paid: Hold = {
        id: "paid",
        cents: Number.MAX_SAFE_INTEGER,
        state: "captured",
        paidTo: "O'Brien \u{1F600}",
      };
      for (const hold of [held("paid"), { ...paid, paidTo: null }, paid]) {
        assert.deepEqual(await ledger.change("paid", () => hold), hold);
        assert.deepEqual(await read(sameLedger, "paid"), hold);
      }
      assert.equal(await read(ledger, "missing"), null);
    });

    await test(`${name}: a change that throws saves nothing and gives its own error`, async () => {
      const error = new Error("no");
      let runs = 0;
      const fail = () => {
        runs += 1;
        throw error;
      };
      await assert.rejects(ledger.change("new", fail), (thrown) => thrown === error);
      assert.equal(await read(ledger, "new"), null);
      await ledger.change("old", () => held("old"));
      await assert.rejects(ledger.change("old", fail), (thrown) => thrown === error);
      assert.deepEqual(await read(ledger, "old"), held("old"));
      assert.equal(runs, 2);
    });

    await test(`${name}: calls racing on one hold each count once`, async () => {
      let runs = 0;
      const addOne = (hold: Hold | null) => {
        runs += 1;
        return held("raced", (hold?.cents ?? 0) + 1);
      };
      await Promise.all(
        Array.from({ length: 40 }, (_, n) =>
          (n % 2 === 0 ? ledger : sameLedger).change("raced", addOne),
        ),
      );
      assert.equal((await read(ledger, "raced"))?.cents, 40);
      assert.equal(runs, 40);
    });

    await test(`${name}: a caller's own copy can't change what is saved`, async () => {
      const mine = { ...held("copied") };
      const answer = await ledger.change("copied", () => mine);
      Object.assign(mine, { cents: 1 });
      Object.assign(answer ?? {}, { cents: 2 });
      Object.assign((await read(ledger, "copied")) ?? {}, { cents: 3 });
      assert.deepEqual(await read(ledger, "copied"), held("copied"));
    });
  }

  await test("a save whose answer got lost still counts as saved", async () => {
    let losesNext = false;
    const transaction = db.$transaction.bind(db);
    const losingAnswers = new Proxy(db, {
      get(target, name): unknown {
        if (name !== "$transaction" || !losesNext) return Reflect.get(target, name);
        losesNext = false;
        return async (...args: Parameters<typeof transaction>) => {
          await transaction(...args);
          throw new Error("connection lost");
        };
      },
    });
    const ledger = createDatabaseLedger(losingAnswers);
    losesNext = true;
    assert.deepEqual(await ledger.change("lost", () => held("lost")), held("lost"));
    assert.equal(losesNext, false);
    assert.deepEqual(await read(database, "lost"), held("lost"));

    // Nothing was saved, so there is nothing to find and the error is told.
    losesNext = true;
    await assert.rejects(read(ledger, "nobody"), /connection lost/);
  });

  await test("a save that failed is told, and the hold is as it was", async () => {
    await database.change("kept", () => held("kept"));
    await db.$executeRaw`ALTER TABLE test_site.holds ADD CONSTRAINT small
      CHECK ((hold->>'cents')::bigint < 500) NOT VALID`;
    try {
      let runs = 0;
      const tooMuch = () => {
        runs += 1;
        return held("kept", 500);
      };
      await assert.rejects(database.change("kept", tooMuch), /small/);
      assert.equal(runs, 1);
    } finally {
      await db.$executeRaw`ALTER TABLE test_site.holds DROP CONSTRAINT small`;
    }
    assert.deepEqual(await read(database, "kept"), held("kept"));
  });

  await test("the holds last when the test site deploys again, and a new round clears them", async () => {
    await database.change("lasting", () => held("lasting"));
    await startRound(db, "1");
    assert.deepEqual(await read(database, "lasting"), held("lasting"));
    await startRound(db, "2");
    assert.equal(await read(database, "lasting"), null);
  });
});
