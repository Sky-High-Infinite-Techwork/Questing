// The test site's own tables, and the wipe that starts its data over. They live in a schema of their own
// and are made with plain SQL, so the real database never gets them.
import type { connectDatabase } from "../../prisma/client.ts";

type Database = ReturnType<typeof connectDatabase>;

/**
 * Makes the test site's tables, then empties the app's tables, the inbox and the pretend payments when
 * the round is a new one, and remembers it. Says whether it did. The first round on a new database has
 * nothing to empty. If any step fails, nothing has changed.
 */
export async function startRound(db: Database, round: string): Promise<boolean> {
  return db.$transaction(async (tx) => {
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
      await tx.$executeRaw`TRUNCATE test_site.holds`;
      await tx.$executeRaw`DELETE FROM test_site.wipe_round`;
    }
    await tx.$executeRaw`INSERT INTO test_site.wipe_round (round) VALUES (${round})`;
    return Boolean(saved);
  });
}
