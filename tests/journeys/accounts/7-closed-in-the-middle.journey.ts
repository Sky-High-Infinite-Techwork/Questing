// Things that happen to a paused or closed account at the same moment, on a real database. The in-test
// database has one connection, so only this proves that they wait for each other.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";

import { connectDatabase } from "../../../server/prisma/client.ts";
import { startSession } from "../../../server/src/accounts/sessions.ts";
import {
  createStandingChanges,
  type EndOpenPosts,
} from "../../../server/src/accounts/standing/change-standing.ts";
import { refuseWhenPaused } from "../../../server/src/accounts/standing/refuse-when-paused.ts";
import { people } from "../seed/world.ts";
import { serverJourney } from "../server-journey.ts";

const accountId = people.pat.id;
const who = { accountId, adminId: people.admin.id };
/** Long enough for the other one to arrive and wait. */
const aMoment = () => setTimeout(300);

/** Tells one side that the other has got somewhere. */
function signal() {
  let give: () => void = () => undefined;
  const given = new Promise<void>((resolve) => {
    give = resolve;
  });
  return { give, given };
}

await serverJourney("a post and a closing never miss each other", async ({ databaseUrl }) => {
  const db = connectDatabase(databaseUrl, 4);
  /** Posts like posting does: lock the account, ask the check, then save. */
  const post = (locked: () => Promise<void> | void) =>
    db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "Account" WHERE "id" = ${accountId}::uuid FOR NO KEY UPDATE`;
      const refusal = await refuseWhenPaused(tx, accountId);
      await locked();
      if (refusal) return refusal.code;
      // Stands in for the post itself, until posting is built.
      const saved = { accountId, kind: "a post", newestLine: "Mow the lawn" };
      await tx.notification.create({ data: { ...saved, eventKey: randomUUID() } });
      return "posted";
    });
  const close = (endOpenPosts: EndOpenPosts) =>
    createStandingChanges({
      db,
      clock: () => new Date(),
      numberKey: "a made-up key",
      endOpenPosts,
    }).close({ ...who, reason: "scamming", why: "Two people told us the same thing." });

  try {
    // The post is first, so the closing waits and then finds it.
    const posting = signal();
    let found = 0;
    const [posted] = await Promise.all([
      post(async () => {
        posting.give();
        await aMoment();
      }),
      posting.given.then(() =>
        close(async (tx) => {
          found = await tx.notification.count({ where: { accountId, kind: "a post" } });
        }),
      ),
    ]);
    assert.deepEqual([posted, found], ["posted", 1]);

    const open = createStandingChanges({
      db,
      clock: () => new Date(),
      numberKey: undefined,
      endOpenPosts: () => Promise.resolve(),
    }).open;
    assert.equal(await open(who), "done");

    // The closing is first, so the post waits and is then refused.
    const closing = signal();
    const [closed, refused] = await Promise.all([
      close(async () => {
        closing.give();
        await aMoment();
      }),
      closing.given.then(() => post(() => undefined)),
    ]);
    assert.deepEqual([closed, refused], ["done", "account_closed"]);
  } finally {
    await db.$disconnect();
  }
});

await serverJourney("two phones at once send one side and one appeal", async (tools) => {
  const db = connectDatabase(tools.databaseUrl, 4);
  const changes = createStandingChanges({
    db,
    clock: () => new Date(),
    numberKey: "a made-up key",
    endOpenPosts: () => Promise.resolve(),
  });
  const reasons = { reason: "scamming", why: "Two people told us the same thing." } as const;
  const signIn = () => db.$transaction((tx) => startSession(tx, accountId, new Date()));
  const phones = [await signIn(), await signIn()];

  /** Holds the standing until both phones wait for it, so neither can finish before the other asks. */
  async function sendTogether(name: "tellYourSide" | "appealClosing") {
    const answers = await db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM "Standing" WHERE "accountId" = ${accountId}::uuid FOR UPDATE`;
        const sent = phones.map(({ sessionToken: token }, phone) =>
          tools.send(
            name,
            { words: `I was in the hospital, says phone ${String(phone)}.` },
            { token, tap: { requestId: randomUUID(), happenedAt: new Date().toISOString() } },
          ),
        );
        for (let waiting = 0, tries = 0; waiting < 2; tries += 1) {
          assert.ok(tries < 50, "Both phones never got as far as the standing");
          await setTimeout(100);
          const [row] = await db.$queryRaw<{ waiting: number }[]>`
            SELECT count(*)::int AS "waiting" FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'`;
          waiting = row?.waiting ?? 0;
        }
        return { sent };
      },
      { timeout: 10_000 },
    );
    const results = await Promise.all(answers.sent);
    const winner = results.findIndex(({ ok }) => ok);
    const refused = results.flatMap((result) => (result.ok ? [] : [result.code]));
    return { refused, words: `I was in the hospital, says phone ${String(winner)}.` };
  }

  try {
    assert.equal(await changes.pause({ ...who, ...reasons }), "done");
    const side = await sendTogether("tellYourSide");
    assert.deepEqual(side.refused, ["already_sent"]);

    assert.equal(await changes.close({ ...who, ...reasons }), "done");
    const appeal = await sendTogether("appealClosing");
    assert.deepEqual(appeal.refused, ["already_appealed"]);

    const saved = await db.standing.findFirstOrThrow({ where: { accountId } });
    assert.deepEqual([saved.side, saved.appeal], [side.words, appeal.words]);
  } finally {
    await db.$disconnect();
  }
});
