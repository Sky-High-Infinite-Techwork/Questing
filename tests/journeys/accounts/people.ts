// What the accounts journeys share: a new person, and how to read what the server answered.
import assert from "node:assert/strict";
import { setTimeout } from "node:timers/promises";

import { connectDatabase } from "../../../server/prisma/client.ts";
import type { Database } from "../seed/world.ts";
import type { serverJourney } from "../server-journey.ts";
import { textsIn } from "../texts.ts";
import type { World } from "../world.ts";

type Tools = Parameters<Parameters<typeof serverJourney>[1]>[0];
type Answer = Awaited<ReturnType<Tools["send"]>>;

export const robin = { firstName: "Robin", lastName: "Test", phone: "+13075550120" } as const;

/** Never the right code, whatever the right one is. */
export function wrongCode(right: string): string {
  return right === "000000" ? "000001" : "000000";
}

export function assertFailed(answer: Answer, code: string): void {
  assert.equal(answer.ok ? "it worked" : answer.code, code);
}

export function assertWorked(answer: Answer): asserts answer is Extract<Answer, { ok: true }> {
  assert.equal(answer.ok ? "it worked" : answer.code, "it worked");
}

/** Signs in with a code, and gives back the proof of it. */
export function tokenIn(answer: Answer): string {
  assertWorked(answer);
  const { sessionToken } = answer.data as { sessionToken: string };
  assert.ok(sessionToken.length > 20);
  return sessionToken;
}

export async function withDatabase<T>(url: string, ask: (db: Database) => Promise<T>): Promise<T> {
  const db = connectDatabase(url);
  try {
    return await ask(db);
  } finally {
    await db.$disconnect();
  }
}

/** Waits until one question to the database is stuck on this kind of lock. */
export async function untilWaiting(db: Database, kind: "advisory" | "relation" | "transactionid") {
  for (let tries = 0; tries < 50; tries += 1) {
    const [row] = await db.$queryRaw<{ waiting: number }[]>`
      SELECT count(*)::int AS "waiting" FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock' AND wait_event = ${kind}`;
    if (row?.waiting === 1) return;
    await setTimeout(100);
  }
  assert.fail(`Nothing waited for the ${kind} lock`);
}

/** Who is on the waitlist, and for which town. */
export function waitlist(databaseUrl: string): Promise<{ phone: string; town: string }[]> {
  return withDatabase(databaseUrl, (db) =>
    db.waitlistEntry.findMany({ select: { phone: true, town: true } }),
  );
}

/** No code, phone number or token in what the server printed, and no code or token in the database. */
export async function assertNothingLeaked(
  world: Pick<World, "textsFile" | "databaseUrl" | "serverLog">,
  tokens: string[] = [],
): Promise<void> {
  const texts = textsIn(world.textsFile);
  const saved = await withDatabase(world.databaseUrl, async (db) =>
    JSON.stringify([
      await db.loginCode.findMany(),
      await db.session.findMany(),
      await db.emailLink.findMany(),
    ]),
  );
  const log = world.serverLog();
  for (const text of texts) {
    if ("code" in text) {
      // On its own, not as six digits inside a longer number.
      const alone = new RegExp(`(?<!\\d)${text.code}(?!\\d)`);
      assert.ok(!alone.test(log), "The server printed a code.");
      assert.ok(!saved.includes(`"${text.code}"`), "The database holds a code as it was texted.");
    }
    assert.ok(!log.includes(text.phone.slice(-10)), "The server printed a phone number.");
  }
  for (const token of tokens) {
    assert.ok(!log.includes(token), "The server printed a token.");
    assert.ok(!saved.includes(token), "The database holds a token as it was given.");
  }
}
