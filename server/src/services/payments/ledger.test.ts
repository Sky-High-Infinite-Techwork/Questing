// Both ledgers keep the promises in ledger.ts, and the one in the database lasts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";

import { withTestSite } from "../../../../tests/payments-ledger.ts";
import { startRound } from "../../../deploy/test/test-data.ts";
import type { Hold } from "../slots.ts";
import { createDatabaseLedger } from "./database-ledger.ts";
import { createMemoryLedger, MaybeSaved, type Ledger } from "./ledger.ts";
import { createTestPayments, type PaymentControl } from "./stand-in.ts";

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

  /** Until this many of the database's calls are waiting for another one. */
  async function waitUntilStuck(calls: number) {
    const start = Date.now();
    while (Date.now() - start < 4_000) {
      const [row] = await db.$queryRaw<{ stuck: number }[]>`
        SELECT count(*)::int AS stuck FROM pg_locks WHERE NOT granted`;
      if (row?.stuck === calls) return;
      await setTimeout(10);
    }
    throw new Error(`never saw ${String(calls)} waiting`);
  }

  /**
   * The same database, but its next transaction loses its answer after `then` has run. With
   * undoNext, that transaction is undone first.
   */
  function losingAnswers() {
    const transaction = db.$transaction.bind(db);
    let then: (() => Promise<unknown>) | null = null;
    let undo = false;
    let down = false;
    const client = new Proxy(db, {
      get(target, name): unknown {
        if (name !== "$transaction") return Reflect.get(target, name);
        return async (...args: Parameters<typeof transaction>) => {
          if (down) throw new Error("no connection");
          const next = then;
          then = null;
          if (!next) return transaction(...args);
          const [work, options] = args;
          const undoes = undo;
          undo = false;
          const ended = transaction(async (tx) => {
            await work(tx);
            if (undoes) throw new Error("undone");
          }, options);
          await (undoes ? assert.rejects(ended, /undone/) : ended);
          await next();
          throw new Error("connection lost");
        };
      },
    });
    return {
      ledger: createDatabaseLedger(client),
      loseNext: (afterSave: () => Promise<unknown> = () => Promise.resolve()) => {
        then = afterSave;
      },
      undoNext: () => {
        undo = true;
      },
      setDown: (now: boolean) => {
        down = now;
        return Promise.resolve();
      },
    };
  }

  await test("a save whose answer got lost still counts as saved", async () => {
    const { ledger, loseNext } = losingAnswers();
    loseNext();
    assert.deepEqual(await ledger.change("lost", () => held("lost")), held("lost"));
    assert.deepEqual(await read(database, "lost"), held("lost"));

    // Nothing was saved, so there is nothing to find and the error is told.
    loseNext();
    await assert.rejects(read(ledger, "nobody"), /connection lost/);
  });

  await test("it still counts when another server changed the hold before we looked", async () => {
    const { ledger, loseNext } = losingAnswers();
    const captured: Hold = { id: "passed on", cents: 100, state: "captured", paidTo: null };
    const paid: Hold = { ...captured, paidTo: "worker" };
    await database.change("passed on", () => held("passed on"));
    loseNext(() => database.change("passed on", () => paid));
    let runs = 0;
    const capture = () => {
      runs += 1;
      return captured;
    };
    assert.deepEqual(await ledger.change("passed on", capture), captured);
    assert.equal(runs, 1);
    assert.deepEqual(await read(database, "passed on"), paid);
  });

  await test("a save that is still going when its answer is lost is waited for", async () => {
    const gate = Promise.withResolvers<undefined>();
    const written = Promise.withResolvers<undefined>();
    let saving: Promise<unknown> | undefined;
    const transaction = db.$transaction.bind(db);
    const client = new Proxy(db, {
      get(target, name): unknown {
        if (name !== "$transaction" || saving) return Reflect.get(target, name);
        return async (...[work, options]: Parameters<typeof transaction>) => {
          saving = transaction(async (tx) => {
            await work(tx);
            written.resolve(undefined);
            await gate.promise;
          }, options);
          await written.promise;
          throw new Error("connection lost");
        };
      },
    });
    const answer = createDatabaseLedger(client).change("going", () => held("going"));
    await Promise.race([answer.catch(() => null), waitUntilStuck(1)]);
    gate.resolve(undefined);
    await saving;
    assert.deepEqual(await answer, held("going"));
  });

  await test("when the database can't be asked, a save is told as unknown until it can", async () => {
    const { ledger, loseNext, setDown } = losingAnswers();
    loseNext(() => setDown(true));
    const error: unknown = await ledger
      .change("unknown", () => held("unknown"))
      .catch((thrown: unknown) => thrown);
    assert.ok(error instanceof MaybeSaved);
    await assert.rejects(error.wasSaved(), /no connection/);
    await setDown(false);
    assert.equal(await error.wasSaved(), true);
  });

  await test("a save that was undone is not counted, even when the hold looks the same since", async () => {
    const { ledger, loseNext, undoNext, setDown } = losingAnswers();
    const makeSame = () => database.change("undone", () => held("undone"));
    undoNext();
    loseNext(makeSame);
    await assert.rejects(
      ledger.change("undone", () => held("undone")),
      /connection lost/,
    );
    undoNext();
    loseNext(() => setDown(true));
    const error: unknown = await ledger
      .change("undone", () => held("undone", 200))
      .catch((thrown: unknown) => thrown);
    await setDown(false);
    assert.ok(error instanceof MaybeSaved);
    assert.equal(await error.wasSaved(), false);
  });

  await test("a decline that was saved without an answer declines only that hold", async () => {
    const { ledger, loseNext, setDown } = losingAnswers();
    const controls: PaymentControl[] = [{ do: "decline_next", call: "hold" }];
    const payments = createTestPayments(ledger, () => controls.splice(0));
    // Nothing goes wrong until the hold itself, because taking this control asks no ledger.
    loseNext(() => setDown(true));
    await assert.rejects(payments.hold("first", 100), MaybeSaved);
    await assert.rejects(payments.hold("second", 100), /no connection/);
    await setDown(false);
    const second = await payments.hold("second", 100);
    assert.equal((await payments.readHold(second))?.state, "held");
    await assert.rejects(payments.hold("first", 100), { reason: "declined" });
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

  await test("a new round also clears a hold that a payment is in the middle of changing", async () => {
    await database.change("midway", () => held("midway"));
    // Stops the payment between reading its hold and writing it, until the gate opens.
    await db.$executeRaw`CREATE FUNCTION test_site.wait_at_gate() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN PERFORM pg_advisory_xact_lock(1); RETURN new; END $$`;
    await db.$executeRaw`CREATE TRIGGER gate BEFORE INSERT ON test_site.holds
      FOR EACH ROW EXECUTE FUNCTION test_site.wait_at_gate()`;
    const captured: Hold = { ...held("midway"), state: "captured", paidTo: null };
    const [capture, reset] = await connectAgain().$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(1)`;
      const capturing = database.change("midway", () => captured);
      await waitUntilStuck(1);
      const resetting = startRound(db, "3");
      // The reset must be waiting too. One that doesn't wait ends here instead.
      await Promise.race([resetting, waitUntilStuck(2)]);
      return [capturing, resetting] as const;
    });
    assert.deepEqual(await capture, captured);
    assert.equal(await reset, true);
    assert.equal(await read(database, "midway"), null);
  });
});
