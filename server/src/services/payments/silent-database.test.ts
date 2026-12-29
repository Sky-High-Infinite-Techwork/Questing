// A database that goes silent ends the call it was answering, and never the ones after it.
import assert from "node:assert/strict";
import { once } from "node:events";
import { connect, createServer, type AddressInfo, type Socket } from "node:net";
import { test } from "node:test";

import { withTestSite } from "../../../../tests/payments-ledger.ts";
import { startRound } from "../../../deploy/test/test-data.ts";
import { createDatabaseLedger } from "./database-ledger.ts";
import { createTestPayments } from "./stand-in.ts";

// The pretend payments refuse to start anywhere else.
process.env.QUESTING_SITE = "test";

/** Longer than any wait for a silent database may take. */
const tooLong = 16_000;

/**
 * Stands between the server and its database. The first connection that sends all of these words, in
 * this order, never gets an answer again. With no words that is the first of all. Neither side is told.
 * With `isCut`, the database also never hears that the server closed a connection.
 */
async function startRelay(database: URL, silentAt: readonly string[], isCut = false) {
  const sockets = new Set<Socket>();
  let wentSilent = false;
  const relay = createServer((server) => {
    const postgres = connect(Number(database.port), database.hostname);
    let isSilent = false;
    let heard = 0;
    for (const socket of [server, postgres]) {
      sockets.add(socket);
      socket.on("error", () => undefined);
    }
    server.on("data", (data) => {
      while (heard < silentAt.length && data.includes(silentAt[heard] ?? "")) heard += 1;
      if (!wentSilent && heard === silentAt.length) {
        wentSilent = isSilent = true;
      }
      postgres.write(data);
    });
    postgres.on("data", (data) => {
      if (!isSilent) server.write(data);
    });
    server.on("close", () => {
      if (!isCut) postgres.destroy();
    });
  });
  relay.listen(0, "127.0.0.1");
  await once(relay, "listening");
  const url = new URL(database);
  url.port = String((relay.address() as AddressInfo).port);
  return {
    url: url.href,
    wentSilent: () => wentSilent,
    stop: () => {
      for (const socket of sockets) socket.destroy();
      relay.close();
    },
  };
}

await withTestSite(async (db, connectAgain, url) => {
  const saved = createTestPayments(createDatabaseLedger(db));

  const moments: [string, string[], "fails" | "works"][] = [
    ["while it connects", [], "fails"],
    ["before a payment", ["BEGIN"], "fails"],
    ["in the middle of a payment", ["pg_advisory_xact_lock"], "fails"],
    ["after it took its controls", ["wipe_round", "COMMIT\0"], "fails"],
    // The hold was saved, so the payment must find that out and not say that it failed.
    ["right after it was told to save", ["INTO test_site.holds", "COMMIT\0"], "works"],
  ];

  await test("a silent database", { concurrency: true }, async (t) => {
    await Promise.all([
      ...moments.map(([when, silentAt, ending]) =>
        t.test(when, { timeout: tooLong }, async (t) => {
          const relay = await startRelay(new URL(url), silentAt);
          t.after(relay.stop);
          const payments = createTestPayments(createDatabaseLedger(connectAgain(relay.url)));

          const first = payments.hold("first " + when, 100);
          // Payments take turns, so this one waits behind the first.
          const second = payments.hold("second " + when, 100);
          if (ending === "fails") await assert.rejects(first);
          else assert.equal((await saved.readHold(await first))?.state, "held");
          assert.ok(relay.wentSilent());
          assert.equal((await saved.readHold(await second))?.state, "held");
        }),
      ),
      // Nothing else in the server limits this one. A transaction has its own limit on the wait.
      t.test("while it connects for a single question", { timeout: tooLong }, async (t) => {
        const relay = await startRelay(new URL(url), []);
        t.after(relay.stop);
        await assert.rejects(connectAgain(relay.url).$queryRaw`SELECT 1`);
        assert.ok(relay.wentSilent());
      }),
      t.test(
        "a payment it was cut off from lets go of its hold",
        { timeout: 25_000 },
        async (t) => {
          const relay = await startRelay(new URL(url), ["pg_advisory_xact_lock"], true);
          t.after(relay.stop);
          const payments = createTestPayments(createDatabaseLedger(connectAgain(relay.url)));
          await assert.rejects(payments.hold("cut off", 100));
          // This waits for the same hold, and fails after 8 seconds if the database still keeps it.
          // It has turns of its own, so the tests beside it never wait for it.
          const another = createTestPayments(createDatabaseLedger(db));
          const id = await another.hold("cut off", 100);
          assert.equal((await another.readHold(id))?.state, "held");
        },
      ),
    ]);
  });

  // After the others, because it keeps every table to itself until the database ends it.
  await test(
    "a new round it was cut off from lets go of its tables",
    { timeout: 40_000 },
    async (t) => {
      // The block after the list with TRUNCATE is the one that takes the tables.
      const relay = await startRelay(new URL(url), ["TRUNCATE", "DO $$"], true);
      t.after(relay.stop);
      const id = await saved.hold("before the round", 100);
      await assert.rejects(startRound(connectAgain(relay.url), "cut off"));
      assert.ok(relay.wentSilent());
      // This waits for the holds, and fails after 8 seconds if the database still keeps them.
      assert.equal((await saved.readHold(id))?.state, "held");
    },
  );
});
