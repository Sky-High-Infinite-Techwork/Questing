// Someone joins the waitlist at the same moment as their account closes, on a real database. The
// in-test database has one connection, so only this proves that the two wait for each other.
import assert from "node:assert/strict";
import { setTimeout } from "node:timers/promises";

import { connectDatabase } from "../../../server/prisma/client.ts";
import { closeAccount } from "../../../server/src/accounts/id/close-account.ts";
import { createStandingChanges } from "../../../server/src/accounts/standing/change-standing.ts";
import { people, type Database } from "../seed/world.ts";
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

/** The two ways an account closes, and what joining the waitlist says after each. */
const closings = [
  {
    by: "the ID check",
    refusal: "not_signed_in",
    close: async (db: Database, accountId: string) => {
      await closeAccount(db, { accountId, phone }, new Date());
      assert.equal(await db.profile.count({ where: { accountId } }), 0);
    },
  },
  {
    by: "an admin",
    refusal: "account_closed",
    close: async (db: Database, accountId: string) => {
      const changes = createStandingChanges({
        db,
        clock: () => new Date(),
        numberKey: "a made-up key",
        endOpenPosts: () => Promise.resolve(),
      });
      const why = "Two people told us the same thing.";
      const who = { accountId, adminId: people.admin.id };
      assert.equal(await changes.close({ ...who, reason: "scamming", why }), "done");
    },
  },
] as const;

type Tools = Parameters<Parameters<typeof serverJourney>[1]>[0];

/** Robin has just signed up. However it goes, the number must not be left on the waitlist. */
async function withRobin(
  { databaseUrl, send, textsFile }: Tools,
  run: (robin: {
    db: Database;
    accountId: string;
    join: () => ReturnType<Tools["send"]>;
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
    });
    assert.deepEqual(await waitlist(databaseUrl), []);
  } finally {
    await db.$disconnect();
  }
}

for (const { by, refusal, close } of closings) {
  await serverJourney(`${by} closes first: joining is refused and saves nothing`, (tools) =>
    withRobin(tools, async ({ db, accountId, join }) => {
      const { closing, joining } = await db.$transaction(async (tx) => {
        // Holds the closing where it needs the account, with the number's turn already taken.
        await tx.$queryRaw`SELECT 1 FROM "Account" WHERE "id" = ${accountId}::uuid FOR UPDATE`;
        const closing = close(db, accountId);
        await untilWaiting(db, "transactionid");
        const joining = join();
        await untilWaiting(db, "advisory");
        return { closing, joining };
      });
      await closing;
      assertFailed(await joining, refusal);
    }),
  );

  await serverJourney(`joining first: ${by} takes the number off again`, (tools) =>
    withRobin(tools, async ({ db, accountId, join }) => {
      const { closing, joining } = await db.$transaction(async (tx) => {
        // Holds the joining just before it saves.
        await tx.$executeRaw`LOCK TABLE "WaitlistEntry" IN SHARE MODE`;
        const joining = join();
        await untilWaiting(db, "relation");
        const closing = close(db, accountId);
        await untilWaiting(db, "advisory");
        return { closing, joining };
      });
      assertWorked(await joining);
      await closing;
    }),
  );
}

await serverJourney("the number moves to a new account while joining waits", (tools) =>
  withRobin(tools, async ({ db, join }) => {
    const { joining } = await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${phone}, 0))`;
      const joining = join();
      await untilWaiting(db, "advisory");
      const { id } = await tx.account.create({ data: { createdAt: new Date() } });
      await tx.profile.update({ where: { phone }, data: { accountId: id } });
      return { joining };
    });
    assertFailed(await joining, "not_signed_in");
  }),
);
