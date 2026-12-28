// Keeps the pretend payments in the test site's database, so they last when its server restarts.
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
      // Postgres's own number for the transaction that saves, so it can say later how that ended.
      let save = null as string | null;
      try {
        await inTransaction(db, async (tx) => {
          await waitForTurn(tx, id);
          const [row] = await tx.$queryRaw<{ hold: Hold }[]>`
            SELECT hold FROM test_site.holds WHERE id = ${id}`;
          const before = row?.hold ?? null;
          made = change(before);
          if (made && !isDeepStrictEqual(made, before)) save = await write(tx, id, made);
        });
        return made;
      } catch (error) {
        // Without a number there was nothing to save.
        if (save === null) throw error;
        const number = save;
        const wasSaved = () => didSave(id, number);
        // The connection can break after the save and before its answer, so ask how it ended.
        const saved = await wasSaved().catch(() => {
          throw new MaybeSaved(wasSaved, error);
        });
        if (saved) return made;
        throw error;
      }
    },
  };

  /** Looks at the transaction and not at the hold, which someone else may have changed since. */
  function didSave(id: string, save: string) {
    return inTransaction(db, async (tx) => {
      // A save that is still going holds this lock, so after it the answer is final.
      await waitForTurn(tx, id);
      const [row] = await tx.$queryRaw<{ status: string | null }[]>`
        SELECT pg_xact_status(${save}::text::xid8) AS status`;
      if (row?.status === "committed") return true;
      if (row?.status === "aborted") return false;
      throw new Error("the database can't say how this save ended");
    });
  }
}

/** Locks the id and not its row, because a new hold has no row to lock yet. */
async function waitForTurn(tx: Prisma.TransactionClient, id: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"hold " + id}, 0))`;
}

/** Gives the number of the transaction it is in. */
async function write(tx: Prisma.TransactionClient, id: string, hold: Hold) {
  const [row] = await tx.$queryRaw<{ save: string }[]>`
    INSERT INTO test_site.holds (id, hold) VALUES (${id}, ${JSON.stringify(hold)}::jsonb)
    ON CONFLICT (id) DO UPDATE SET hold = excluded.hold
    RETURNING pg_current_xact_id()::text AS save`;
  if (!row) throw new Error("the hold was not written");
  return row.save;
}
