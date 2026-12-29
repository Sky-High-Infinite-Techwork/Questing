// Someone joins the waitlist at the same moment as their account closes, on a real database. The
// in-test database has one connection, so only this proves that the two wait for each other.
import assert from "node:assert/strict";
import { setTimeout } from "node:timers/promises";

import { connectDatabase } from "../../../server/prisma/client.ts";
import { closeAccount } from "../../../server/src/accounts/id/close-account.ts";
import type { Database } from "../seed/world.ts";
import { serverJourney } from "../server-journey.ts";
import { newestCode } from "../texts.ts";
import { assertFailed, assertWorked, robin, tokenIn, waitlist } from "./people.ts";

const { phone } = robin;
const elsewhere = { town: "somewhere else" };

/** Waits until one question to the database is stuck on this kind of lock. */
async function untilWaiting(db: Database, kind: "advisory" | "relation" | "transactionid") {
  for (let tries = 0; tries < 50; tries += 1) {
    const [row] = await db.$queryRaw<{ waiting: number }[]>`
      SELECT count(*)::int AS "waiting" FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock' AND wait_event = ${kind}`;
    if (row?.waiting === 1) return;
    await setTimeout(100);
  }
  assert.fail(`Nothing waited for the ${kind} lock`);
}

type Tools = Parameters<Parameters<typeof serverJourney>[1]>[0];

/** Robin has just signed up. `close` closes the account the way a failed ID check does. */
async function withRobin(
  { databaseUrl, send, textsFile }: Tools,
  run: (robin: {
    db: Database;
    accountId: string;
    join: () => ReturnType<Tools["send"]>;
    close: () => Promise<void>;
  }) => Promise<void>,
) {
  const db = connectDatabase(databaseUrl, 4);
  try {
    assertWorked(await send("requestSignUpCode", robin));
    const token = tokenIn(await send("signUp", { ...robin, code: newestCode(textsFile, phone) }));
    const { accountId } = await db.profile.findUniqueOrThrow({ where: { phone } });
    await run({
      db,
      accountId,
      join: () => send("joinWaitlist", elsewhere, { token }),
      close: () => closeAccount(db, { accountId, phone }, new Date()),
    });
    assert.equal(await db.profile.count({ where: { accountId } }), 0);
    assert.deepEqual(await waitlist(databaseUrl), []);
  } finally {
    await db.$disconnect();
  }
}

await serverJourney("closing first: joining asks for a sign-in and saves nothing", (tools) =>
  withRobin(tools, async ({ db, accountId, join, close }) => {
    const { closing, joining } = await db.$transaction(async (tx) => {
      // Holds the closing at its last step, after it has emptied the waitlist.
      await tx.$queryRaw`SELECT 1 FROM "Account" WHERE "id" = ${accountId}::uuid FOR UPDATE`;
      const closing = close();
      await untilWaiting(db, "transactionid");
      const joining = join();
      await untilWaiting(db, "advisory");
      return { closing, joining };
    });
    await closing;
    assertFailed(await joining, "not_signed_in");
  }),
);

await serverJourney("joining first: closing takes the number off again", (tools) =>
  withRobin(tools, async ({ db, join, close }) => {
    const { closing, joining } = await db.$transaction(async (tx) => {
      // Holds the joining just before it saves.
      await tx.$executeRaw`LOCK TABLE "WaitlistEntry" IN SHARE MODE`;
      const joining = join();
      await untilWaiting(db, "relation");
      const closing = close();
      await untilWaiting(db, "advisory");
      return { closing, joining };
    });
    assertWorked(await joining);
    await closing;
  }),
);
