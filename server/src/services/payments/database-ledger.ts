// Keeps the pretend payments in the test site's database, so they last when its server restarts.
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

import type { Prisma, PrismaClient } from "../../../prisma/generated/client.ts";
import { inTransaction } from "../../actions/repeat/request.ts";
import type { Hold } from "../slots.ts";
import { MaybeSaved, type Ledger } from "./ledger.ts";

/** Its table is made by server/deploy/test/test-data.ts, so only a test site has one. */
export function createDatabaseLedger(db: PrismaClient): Ledger {
  return {
    change: async (id, change) => {
      let made: Hold | null = null;
      // The name of this save, kept with it, so a look at the database can tell if it was saved.
      let save = null as string | null;
      try {
        await inTransaction(db, async (tx) => {
          await waitForTurn(tx, id);
          const [row] = await tx.$queryRaw<{ hold: Hold }[]>`
            SELECT hold FROM test_site.holds WHERE id = ${id}`;
          const before = row?.hold ?? null;
          // Asked after the hold, because reading the hold is what keeps a wipe out until we are done.
          made = change(before, await readRound(tx));
          if (!made || isDeepStrictEqual(made, before)) return;
          const name = randomUUID();
          await write(tx, id, made, name);
          save = name;
        });
        return made;
      } catch (error) {
        // Without a name there was nothing to save.
        if (save === null) throw error;
        const name = save;
        const wasSaved = () => didSave(id, name);
        // The connection can break after the save and before its answer, so ask how it ended.
        const saved = await wasSaved().catch(() => {
          throw new MaybeSaved(wasSaved, error);
        });
        if (saved) return made;
        throw error;
      }
    },
    duringRound: (work) =>
      inTransaction(db, async (tx) => {
        // Every reader of the holds takes this lock, and a wipe waits for it.
        await tx.$executeRaw`LOCK TABLE test_site.holds IN ACCESS SHARE MODE`;
        return work(await readRound(tx));
      }),
  };

  /**
   * Looks for the name and not at the hold, which someone else may have changed since. Postgres's
   * number for the transaction can't tell either, because after a crash it can use one again.
   */
  function didSave(id: string, save: string) {
    return inTransaction(db, async (tx) => {
      // A save that is still going holds this lock, so after it the answer is final.
      await waitForTurn(tx, id);
      const found = await tx.$queryRaw<unknown[]>`
        SELECT id FROM test_site.saves WHERE id = ${save}::uuid`;
      return found.length > 0;
    });
  }
}

/** Locks the id and not its row, because a new hold has no row to lock yet. */
async function waitForTurn(tx: Prisma.TransactionClient, id: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"hold " + id}, 0))`;
}

/** Postgres's own mark on the row, because the same round can be asked for twice. */
async function readRound(tx: Prisma.TransactionClient) {
  const [row] = await tx.$queryRaw<{ round: string }[]>`
    SELECT xmin::text AS round FROM test_site.wipe_round`;
  if (!row) throw new Error("the test site has no round yet");
  return row.round;
}

/** Saves the hold and the name of this save together, so there is never one without the other. */
async function write(tx: Prisma.TransactionClient, id: string, hold: Hold, save: string) {
  await tx.$executeRaw`
    WITH named AS (INSERT INTO test_site.saves (id) VALUES (${save}::uuid))
    INSERT INTO test_site.holds (id, hold) VALUES (${id}, ${JSON.stringify(hold)}::jsonb)
    ON CONFLICT (id) DO UPDATE SET hold = excluded.hold`;
}
