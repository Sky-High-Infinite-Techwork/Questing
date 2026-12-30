// Both ledgers keep the promises in ledger.ts, and the one in the database lasts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";

import { withTestSite } from "../../../../tests/payments-ledger.ts";
import { startRound } from "../../../deploy/test/test-data.ts";
import { Prisma } from "../../../prisma/generated/client.ts";
import type { Hold } from "../slots.ts";
import { createDatabaseLedger } from "./database-ledger.ts";
import { createMemoryLedger, MaybeSaved, type Ledger } from "./ledger.ts";
import { createTestPayments, type PaymentControl } from "./stand-in.ts";

// The pretend payments refuse to start anywhere else.
process.env.QUESTING_SITE = "test";

const held = (id: string, cents = 100): Hold => ({ id, cents, state: "held" });
const read = (ledger: Ledger, id: string) => ledger.change(id, (hold) => hold);

await withTestSite(async (db, connectAgain, postgresUrl) => {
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

  /** Payments that decline the next hold, and lose the answer of that save and then the database. */
  function losingDecline() {
    const { ledger, loseNext, setDown } = losingAnswers();
    const controls: PaymentControl[] = [{ do: "decline_next", call: "hold" }];
    const payments = createTestPayments(ledger, () => {
      // Taking the controls asks the ledger too, so the next one after this is the save.
      if (controls.length > 0) loseNext(() => setDown(true));
      return controls.splice(0);
    });
    return { payments, setDown };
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

  await test("a save that a crash undid is not counted, even when its number was used again", async () => {
    const { ledger, loseNext } = losingAnswers();
    // After such a crash the save is gone, but Postgres says that its number was saved.
    loseNext(() => db.$executeRaw`TRUNCATE test_site.holds, test_site.saves`);
    await assert.rejects(
      ledger.change("crashed", () => held("crashed")),
      /connection lost/,
    );
    assert.equal(await read(database, "crashed"), null);
  });

  await test("a decline that was saved without an answer declines only that hold", async () => {
    const { payments, setDown } = losingDecline();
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
    assert.notEqual(await countSaves(), 0);
    await startRound(db, "2");
    assert.equal(await read(database, "lasting"), null);
    assert.equal(await countSaves(), 0);
  });

  async function countSaves() {
    const [row] = await db.$queryRaw<{ saves: number }[]>`
      SELECT count(*)::int AS saves FROM test_site.saves`;
    return row?.saves;
  }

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

  await test("a change that waited for a new round is told the new one", async () => {
    const gate = "CREATE TRIGGER gate BEFORE INSERT ON test_site.wipe_round";
    await db.$executeRawUnsafe(`${gate} FOR EACH ROW EXECUTE FUNCTION test_site.wait_at_gate()`);
    let told: string | undefined;
    const [reset, change] = await connectAgain().$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(1)`;
      const resetting = startRound(db, "3b");
      // The holds are wiped, but the new round isn't there yet.
      await waitUntilStuck(1);
      const changing = database.change("waited", (hold, round) => {
        told = round;
        return hold;
      });
      await waitUntilStuck(2);
      return [resetting, changing] as const;
    });
    assert.equal(await reset, true);
    await change;
    assert.equal(told, await database.duringRound((round) => Promise.resolve(round)));
    await db.$executeRaw`DROP TRIGGER gate ON test_site.wipe_round`;
  });

  /** Keeps a hold in use, like a payment in progress, until `during` has run. */
  async function whileInUse<T>(during: (tx: Prisma.TransactionClient) => Promise<T>) {
    return connectAgain().$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM test_site.holds`;
      return during(tx);
    });
  }

  await test("a new round tries again until a slow payment is done", async () => {
    await database.change("slow", () => held("slow"));
    const quick = { lockWait: 100, tries: 50, pause: 10 };
    const resetting = await whileInUse(async () => {
      const reset = startRound(db, "4", quick);
      // Longer than one try waits.
      const early = await Promise.race([reset.catch(String), setTimeout(400, "still trying")]);
      assert.equal(early, "still trying");
      return { reset };
    });
    assert.equal(await resetting.reset, true);
    assert.equal(await read(database, "slow"), null);
  });

  await test("a new round that never gets its turn says so, and changes nothing", async () => {
    await database.change("busy", () => held("busy"));
    await whileInUse(() =>
      assert.rejects(startRound(db, "5", { lockWait: 100, tries: 2, pause: 10 }), {
        message: "Something kept using the old data, so nothing changed. Deploy again.",
      }),
    );
    // A wait that is used up must not turn into one without an end.
    const noWait = { lockWait: 0, tries: 1, pause: 10 };
    await whileInUse(() => assert.rejects(startRound(db, "5", noWait), /nothing changed/));
    assert.deepEqual(await read(database, "busy"), held("busy"));
    assert.equal(await startRound(db, "4"), false);
  });

  for (const [what, lock] of [
    ["row", Prisma.sql`SELECT round FROM test_site.wipe_round FOR UPDATE`],
    ["table", Prisma.sql`LOCK TABLE test_site.wipe_round`],
  ] as const) {
    await test(`a new round also waits for someone who holds the round's ${what}`, async () => {
      await database.change("kept", () => held("kept"));
      const holding = await connectAgain().$transaction(async (tx) => {
        await tx.$executeRaw(lock);
        const start = (tries: number) =>
          startRound(withoutDetails(), "4 " + what, { lockWait: 200, tries, pause: 10 });
        await assert.rejects(start(2), /Something kept using the old data/);
        const reset = start(50);
        // Longer than one try waits.
        const early = await Promise.race([reset.catch(String), setTimeout(500, "still trying")]);
        assert.equal(early, "still trying");
        // Not one of the failed tries changed anything.
        const saved = await tx.$queryRaw`SELECT hold FROM test_site.holds WHERE id = 'kept'`;
        assert.deepEqual(saved, [{ hold: held("kept") }]);
        return { reset };
      });
      assert.equal(await holding.reset, true);
      assert.equal(await read(database, "kept"), null);
    });
  }

  await test("one try waits for all its locks together, and then gives up clearly", async () => {
    const releaseFirst = Promise.withResolvers<undefined>();
    const isTaken = Promise.withResolvers<undefined>();
    const first = connectAgain().$transaction(async (tx) => {
      await tx.$executeRaw`LOCK TABLE test_site.messages`;
      isTaken.resolve(undefined);
      await releaseFirst.promise;
    });
    await isTaken.promise;
    await whileInUse(async () => {
      const start = Date.now();
      const reset = startRound(db, "5", { lockWait: 2_500, tries: 1, pause: 10 });
      const refused = assert.rejects(reset, /Something kept using the old data/);
      await setTimeout(2_000);
      releaseFirst.resolve(undefined);
      await refused;
      // With a full wait for the second lock, this takes at least 4.5 seconds.
      assert.ok(Date.now() - start < 4_000);
    });
    await first;
  });

  /** The same database, but its errors say nothing about what went wrong. */
  function withoutDetails(real = db) {
    const transaction = real.$transaction.bind(real);
    return new Proxy(real, {
      get(target, name): unknown {
        if (name !== "$transaction") return Reflect.get(target, name);
        return (...[work, options]: Parameters<typeof transaction>) =>
          transaction((tx) => {
            const hide =
              (run: typeof tx.$executeRaw) =>
              async (...args: Parameters<typeof run>) => {
                try {
                  return await run.apply(tx, args);
                } catch {
                  throw new Error("something went wrong");
                }
              };
            return work(
              new Proxy(tx, {
                get: (target, name): unknown =>
                  name === "$executeRaw" ? hide(tx.$executeRaw) : Reflect.get(target, name),
              }),
            );
          }, options);
      },
    });
  }

  await test("a new round tries again when it and someone else wait for each other", async () => {
    // Each side looks for a deadlock once, this long after it starts to wait, and the side that finds
    // one is stopped. So the reset looks late enough to see us wait, and we never look.
    const url = new URL(postgresUrl);
    url.searchParams.set("options", "-c deadlock_timeout=2500");
    // It must notice by itself, because the shape of Prisma's error can change.
    const resetDb = withoutDetails(connectAgain(url.href));
    const waitForEachOther = (tries: number) =>
      whileInUse(async (tx) => {
        await tx.$executeRaw`SET LOCAL deadlock_timeout = '1min'`;
        const reset = startRound(resetDb, "5", { lockWait: 9_000, tries, pause: 10 });
        reset.catch(() => undefined);
        await waitUntilStuck(1);
        // The reset has this one already, and waits for the holds. We only get it when its try ends.
        await tx.$executeRaw`LOCK TABLE test_site.messages`;
        return { reset };
      });
    const { reset: onlyTry } = await waitForEachOther(1);
    await assert.rejects(onlyTry, (error: Error) => {
      assert.match(String(error.cause), /deadlock detected/);
      return true;
    });
    const { reset: withAnother } = await waitForEachOther(2);
    assert.equal(await withAnother, true);
  });

  await test("a first round also waits for someone who holds the round's table", async () => {
    await db.$executeRaw`DELETE FROM test_site.wipe_round`;
    const holding = await connectAgain().$transaction(async (tx) => {
      // Others can still read it, so only saving the round has to wait.
      await tx.$executeRaw`LOCK TABLE test_site.wipe_round IN SHARE MODE`;
      const start = (tries: number) =>
        startRound(withoutDetails(), "5", { lockWait: 100, tries, pause: 10 });
      await assert.rejects(start(2), /Something kept using the old data/);
      return { reset: start(100) };
    });
    assert.equal(await holding.reset, false);
    assert.equal(await startRound(db, "5"), false);
  });

  await test("several first rounds at once on a new database all work", async () => {
    await db.$executeRaw`DROP SCHEMA test_site CASCADE`;
    const all = [db, connectAgain(), connectAgain(), connectAgain()];
    const empties = await Promise.all(all.map((each) => startRound(each, "5")));
    assert.deepEqual(empties, [false, false, false, false]);
  });

  /** A server that keeps running while another one starts the data over. */
  function runningServer(ledger = createDatabaseLedger(connectAgain())) {
    const controls: PaymentControl[] = [];
    return { controls, payments: createTestPayments(ledger, () => controls.splice(0)) };
  }

  await test("a new round drops the controls of a server that is still running", async () => {
    const { controls, payments } = runningServer();
    controls.push({ do: "decline_next", call: "capture" }, { do: "repeat_error", key: "job" });
    assert.equal(await payments.findHold("job"), null);
    await startRound(db, "6");
    // Back to the round it knew, which is still a new wipe.
    await startRound(db, "5");
    const id = await payments.hold("job", 100);
    await payments.capture(id);
    assert.equal((await payments.readHold(id))?.state, "captured");
  });

  await test("a hold that was wiped can be asked to end, but a typo still fails every call", async () => {
    const { ledger, setDown } = losingAnswers();
    const { controls, payments } = runningServer(ledger);
    const id = await payments.hold("job", 100);
    await startRound(db, "6");
    controls.push({ do: "expire", hold: id });
    // The first try doesn't get to it.
    await setDown(true);
    await assert.rejects(payments.findHold("job"), /no connection/);
    await setDown(false);
    assert.equal(await payments.findHold("job"), null);

    controls.push({ do: "expire", hold: "typo" });
    await assert.rejects(payments.findHold("job"), /no hold to end: typo/);
    await assert.rejects(payments.findHold("job"), /no hold to end: typo/);
    await startRound(db, "7");
    assert.equal(await payments.findHold("job"), null);
  });

  await test("right after a new round, asking to end a wiped hold is no mistake until it worked", async () => {
    const { ledger, setDown } = losingAnswers();
    let breaksNext = false;
    const { controls, payments } = runningServer({
      ...ledger,
      duringRound: async (work) => {
        const result = await ledger.duringRound(work);
        if (breaksNext) await setDown(true);
        breaksNext = false;
        return result;
      },
    });
    const id = await payments.hold("job", 100);
    await startRound(db, "7b");
    controls.push({ do: "expire", hold: id });
    // This call learns of the new round and takes the control, but can't look for the hold.
    breaksNext = true;
    await assert.rejects(payments.findHold("job"), /no connection/);
    await setDown(false);
    assert.equal(await payments.findHold("job"), null);
    controls.push({ do: "expire", hold: id });
    await assert.rejects(payments.findHold("job"), /no hold to end: hold:job/);
  });

  await test("a new round forgets a decline that nobody could say was saved", async () => {
    const { payments, setDown } = losingDecline();
    await assert.rejects(payments.hold("first", 100), MaybeSaved);
    await setDown(false);
    await startRound(db, "8");
    const second = await payments.hold("second", 100);
    assert.equal((await payments.readHold(second))?.state, "held");
  });

  /** A running server, and a way to start a new round right after its next look at the round. */
  function serverWithLateWipe() {
    let wipe: (() => Promise<unknown>) | null = null;
    const server = runningServer({
      ...database,
      duringRound: async (work) => {
        const result = await database.duringRound(work);
        const next = wipe;
        wipe = null;
        await next?.();
        return result;
      },
    });
    return {
      ...server,
      wipeLate: (then: () => Promise<unknown>) => {
        wipe = then;
      },
    };
  }

  await test("a new round in the middle of a call keeps old controls out of the new holds", async () => {
    const old: [string, PaymentControl][] = [
      ["9", { do: "decline_next", call: "hold" }],
      ["10", { do: "lose_next_reply", call: "hold" }],
      ["11", { do: "expire", hold: "hold:late" }],
    ];
    for (const [round, control] of old) {
      const { controls, payments, wipeLate } = serverWithLateWipe();
      await database.change("hold:late", () => held("hold:late"));
      controls.push(control);
      wipeLate(() => startRound(db, round));
      const id = await payments.hold("late", 100);
      assert.equal((await payments.readHold(id))?.state, "held", control.do);
    }
  });

  await test("a new round in the middle of a call keeps what was asked for after it", async () => {
    const { controls, payments, wipeLate } = serverWithLateWipe();
    wipeLate(async () => {
      await startRound(db, "12");
      controls.push({ do: "decline_next", call: "hold" });
    });
    await assert.rejects(payments.hold("after", 100), { reason: "declined" });
  });

  await test("a control from a call that couldn't tell the round only counts in the round before", async () => {
    const { ledger, setDown } = losingAnswers();
    const { controls, payments } = runningServer(ledger);
    const askWhileDown = async () => {
      controls.push({ do: "decline_next", call: "hold" });
      await setDown(true);
      await assert.rejects(payments.findHold("job"), /no connection/);
      await setDown(false);
    };
    assert.equal(await payments.findHold("job"), null);
    await askWhileDown();
    await assert.rejects(payments.hold("same round", 100), { reason: "declined" });

    await askWhileDown();
    await startRound(db, "13");
    const id = await payments.hold("job", 100);
    assert.equal((await payments.readHold(id))?.state, "held");
  });

  await test("a control nobody can tie to a round is dropped, and the call that took it says so", async () => {
    const old: PaymentControl[] = [
      { do: "expire", hold: "hold:first" },
      { do: "expire", hold: "typo" },
      { do: "decline_next", call: "hold" },
      { do: "go_down_next", call: "hold" },
      { do: "lose_next_reply", call: "hold" },
      { do: "repeat_error", key: "first" },
    ];
    for (const [index, control] of old.entries()) {
      await database.change("hold:first", () => held("hold:first"));
      const { ledger, setDown } = losingAnswers();
      // Nothing worked yet on this server, so it never knew a round.
      await setDown(true);
      const { controls, payments } = runningServer(ledger);
      controls.push(control);
      await assert.rejects(payments.findHold("first"), (error: Error) => {
        assert.match(error.message, /dropped 1 payments control/);
        assert.match(String(error.cause), /no connection/);
        return true;
      });
      // Nothing is left to drop, so this is only the database's own error.
      await assert.rejects(payments.findHold("first"), /no connection/);
      await startRound(db, `first ${String(index)}`);
      await setDown(false);
      const id = await payments.hold("first", 100);
      assert.equal((await payments.readHold(id))?.state, "held", control.do);

      controls.push({ do: "decline_next", call: "capture" });
      await assert.rejects(payments.capture(id), { reason: "declined" });
    }
  });

  await test("a new round waits while controls are taken, and then drops them", async () => {
    const resets: Promise<boolean>[] = [];
    let asked: PaymentControl[] = [];
    const payments = createTestPayments(database, async () => {
      const taken = asked;
      asked = [];
      if (taken.length > 0) {
        resets.push(startRound(connectAgain(), "14"));
        await waitUntilStuck(1);
      }
      return taken;
    });
    assert.equal(await payments.findHold("taking"), null);
    asked = [{ do: "decline_next", call: "hold" }];
    const id = await payments.hold("taking", 100);
    assert.deepEqual(await Promise.all(resets), [true]);
    assert.equal((await payments.readHold(id))?.state, "held");
  });
});
