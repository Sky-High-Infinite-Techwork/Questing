// The test site's own tables, and the wipe that starts its data over. They live in a schema of their own
// and are made with plain SQL, so the real database never gets them.
import { setTimeout } from "node:timers/promises";

import type { connectDatabase } from "../../prisma/client.ts";
import { Prisma } from "../../prisma/generated/client.ts";

type Database = ReturnType<typeof connectDatabase>;

/**
 * How long one try waits for each lock, in milliseconds, and how the tries are spread. While a try
 * waits, everyone else waits behind it, so it is short. Together they outlast a stuck payment, which
 * inTransaction ends within 20 seconds.
 */
const patience = { lockWait: 3_000, tries: 6, pause: 2_000 };

/** What Postgres says when a lock took too long, and when two transactions waited for each other. */
const inTheWay = new Set(["55P03", "40P01"]);

/**
 * Makes the test site's tables, then empties the app's tables, the inbox and the pretend payments when
 * the round is a new one, and remembers it. Says whether it did. The first round on a new database has
 * nothing to empty. If any step fails, nothing has changed. If someone is using the data, it tries again.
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
      if (!inTheWay.has(databaseCode(error) ?? "")) throw error;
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
    await tx.$queryRaw`SELECT set_config('lock_timeout', ${String(lockWait)}, true)`;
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
    // One row for each save of a hold, so a lost answer can be looked up.
    await tx.$executeRaw`CREATE TABLE IF NOT EXISTS test_site.saves (id uuid PRIMARY KEY)`;
    const [saved] = await tx.$queryRaw<{ round: string }[]>`SELECT round FROM test_site.wipe_round`;
    if (saved?.round === round) return false;

    if (saved) {
      // Prisma's own table stays, because it says which migrations have run.
      await tx.$executeRaw`
        DO $$ DECLARE app_tables text; BEGIN
          SELECT string_agg(format('%I.%I', schemaname, tablename), ', ') INTO app_tables
            FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations';
          IF app_tables IS NOT NULL THEN EXECUTE 'TRUNCATE ' || app_tables; END IF;
        END $$`;
      await tx.$executeRaw`DELETE FROM test_site.messages`;
      // Unlike DELETE, this waits for a payment that has read its hold, which would write it back after.
      await tx.$executeRaw`TRUNCATE test_site.holds, test_site.saves`;
      await tx.$executeRaw`DELETE FROM test_site.wipe_round`;
    }
    await tx.$executeRaw`INSERT INTO test_site.wipe_round (round) VALUES (${round})`;
    return Boolean(saved);
  };
  return db.$transaction(work, { maxWait: 10_000, timeout: 20_000 });
}

/** Postgres's own code for what went wrong, which Prisma keeps deep inside its error. */
function databaseCode(error: unknown): string | undefined {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return undefined;
  const inner = error.meta?.driverAdapterError as { cause?: { originalCode?: string } } | undefined;
  return inner?.cause?.originalCode;
}
