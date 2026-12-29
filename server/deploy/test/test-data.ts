// The test site's own tables, and the wipe that starts its data over. They live in a schema of their own
// and are made with plain SQL, so the real database never gets them.
import { setTimeout } from "node:timers/promises";

import type { connectDatabase } from "../../prisma/client.ts";
import type { Prisma } from "../../prisma/generated/client.ts";
import { longestPause } from "../../src/actions/repeat/request.ts";

type Database = ReturnType<typeof connectDatabase>;

/**
 * How long one try waits for all its locks together, in milliseconds, and how the tries are spread.
 * While a try waits, everyone else waits behind it, so it is short. Together they outlast a stuck
 * payment, which inTransaction ends within 20 seconds.
 */
const patience = { lockWait: 3_000, tries: 6, pause: 2_000 };

/** Someone kept using the data for too long, or waited for us while we waited for them. */
class InTheWay extends Error {}

/**
 * Makes the test site's tables, then empties the app's tables, the inbox and the pretend payments when
 * the round is a new one, and remembers it. Says whether it did. The first round on a new database has
 * nothing to empty. If someone is using the data, it tries again, and a failed try changes nothing. Only
 * when the connection breaks at the very end can the new round be saved without us hearing it.
 */
export async function startRound(
  db: Database,
  round: string,
  { lockWait, tries, pause } = patience,
): Promise<boolean> {
  for (let left = tries - 1; ; left -= 1) {
    try {
      return await tryRound(db, round, lockWait);
    } catch (error) {
      if (!(error instanceof InTheWay)) throw error;
      if (left <= 0) {
        throw new Error("Something kept using the old data, so nothing changed. Deploy again.", {
          cause: error,
        });
      }
    }
    await setTimeout(pause);
  }
}

function tryRound(db: Database, round: string, lockWait: number): Promise<boolean> {
  const work = async (tx: Prisma.TransactionClient) => {
    const stopAt = Date.now() + lockWait;
    await tx.$queryRaw`
      SELECT set_config('idle_in_transaction_session_timeout', ${longestPause}, true),
        set_config('test_site.round', ${round}, true)`;
    // One reset at a time, because two that make the same table at once can fail.
    await runBefore(stopAt, tx, ["SELECT pg_advisory_xact_lock(hashtextextended('new round', 0))"]);
    await tx.$executeRaw`CREATE SCHEMA IF NOT EXISTS test_site`;
    await tx.$executeRaw`CREATE TABLE IF NOT EXISTS test_site.wipe_round (round text NOT NULL)`;
    await tx.$executeRaw`
      CREATE TABLE IF NOT EXISTS test_site.messages (
        id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        sent_to text NOT NULL,
        words text NOT NULL,
        sent_at timestamptz NOT NULL DEFAULT clock_timestamp()
      )`;
    await tx.$executeRaw`
      CREATE TABLE IF NOT EXISTS test_site.wrong_tries (
        visitor text PRIMARY KEY,
        tries integer NOT NULL,
        last_at timestamptz NOT NULL DEFAULT now()
      )`;
    await tx.$executeRaw`
      CREATE TABLE IF NOT EXISTS test_site.holds (id text PRIMARY KEY, hold jsonb NOT NULL)`;
    // One row for each save of a hold, so a lost answer can be looked up. The rows stay until the next
    // round: they are tiny, and nobody can say how late a server will still ask for one.
    await tx.$executeRaw`CREATE TABLE IF NOT EXISTS test_site.saves (id uuid PRIMARY KEY)`;
    await runBefore(stopAt, tx, ["LOCK TABLE test_site.wipe_round IN ACCESS SHARE MODE"]);
    const [saved] = await tx.$queryRaw<{ round: string }[]>`SELECT round FROM test_site.wipe_round`;
    if (saved?.round === round) return false;

    const tables = saved ? await tablesToEmpty(tx) : [];
    await runBefore(stopAt, tx, [
      // Unlike DELETE, a lock waits for a payment that has read its hold, which would write it back
      // after.
      ...tables.map((table) => "LOCK TABLE " + table),
      ...(saved ? ["TRUNCATE " + tables.join(", ")] : []),
      "DELETE FROM test_site.wipe_round",
      "INSERT INTO test_site.wipe_round (round) VALUES (current_setting('test_site.round'))",
    ]);
    return Boolean(saved);
  };
  return db.$transaction(work, { maxWait: 10_000, timeout: 20_000 });
}

async function tablesToEmpty(tx: Prisma.TransactionClient) {
  // Prisma's own table stays, because it says which migrations have run.
  const app = await tx.$queryRaw<{ name: string }[]>`
    SELECT format('%I.%I', schemaname, tablename) AS name FROM pg_tables
      WHERE schemaname = 'public' AND tablename <> '_prisma_migrations' ORDER BY tablename`;
  return [
    ...app.map(({ name }) => name),
    "test_site.messages",
    "test_site.holds",
    "test_site.saves",
  ];
}

/**
 * Runs everything that may have to wait for someone else. Each step gets what is left of the one wait.
 * It is timed and caught in the database, because Prisma's error for it has no fixed shape.
 */
async function runBefore(stopAt: number, tx: Prisma.TransactionClient, steps: string[]) {
  await tx.$queryRaw`
    SELECT set_config('test_site.steps', ${JSON.stringify(steps)}, true),
      set_config('test_site.time_left', ${String(stopAt - Date.now())}, true)`;
  await tx.$executeRaw`
    DO $$ DECLARE
      stop_at timestamptz := clock_timestamp()
        + current_setting('test_site.time_left')::int * interval '1 millisecond';
      step text;
      time_left int;
    BEGIN
      FOR step IN SELECT jsonb_array_elements_text(current_setting('test_site.steps')::jsonb) LOOP
        time_left := extract(epoch FROM stop_at - clock_timestamp()) * 1000;
        -- Not 0, which means no limit.
        PERFORM set_config('lock_timeout', greatest(time_left, 1)::text, true);
        EXECUTE step;
      END LOOP;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM set_config('test_site.in_the_way', SQLERRM, true);
    END $$`;
  const [found] = await tx.$queryRaw<{ reason: string | null }[]>`
    SELECT current_setting('test_site.in_the_way', true) AS reason`;
  if (found?.reason) throw new InTheWay(found.reason);
}
