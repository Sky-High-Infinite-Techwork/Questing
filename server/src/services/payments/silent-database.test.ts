// A database that goes silent ends the call it was answering, and never the ones after it.
import assert from "node:assert/strict";
import { once } from "node:events";
import { connect, createServer, type AddressInfo, type Socket } from "node:net";
import { test } from "node:test";

import { withTestSite } from "../../../../tests/payments-ledger.ts";
import { createDatabaseLedger } from "./database-ledger.ts";
import { createTestPayments } from "./stand-in.ts";

/** Longer than any wait for a silent database may take. */
const tooLong = 16_000;

/**
 * Stands between the server and its database. The first connection that sends these words, or the
 * first of all when there are none, never gets an answer again. Neither side is told.
 */
async function startRelay(database: URL, silentAt: string | null) {
  const sockets = new Set<Socket>();
  let wentSilent = false;
  const relay = createServer((server) => {
    const postgres = connect(Number(database.port), database.hostname);
    let isSilent = false;
    for (const socket of [server, postgres]) {
      sockets.add(socket);
      socket.on("error", () => undefined);
    }
    server.on("data", (data) => {
      if (!wentSilent && (silentAt === null || data.includes(silentAt))) {
        wentSilent = isSilent = true;
      }
      postgres.write(data);
    });
    postgres.on("data", (data) => {
      if (!isSilent) server.write(data);
    });
    server.on("close", () => postgres.destroy());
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

  const moments: [string, string | null, "fails" | "works"][] = [
    ["while it connects", null, "fails"],
    ["before a payment", "BEGIN", "fails"],
    ["in the middle of a payment", "pg_advisory_xact_lock", "fails"],
    // The hold was saved, so the payment must find that out and not say that it failed.
    ["right after it was told to save", "COMMIT\0", "works"],
  ];

  await test("a silent database", { concurrency: true }, async (t) => {
    await Promise.all(
      moments.map(([when, silentAt, ending]) =>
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
    );
  });
});
