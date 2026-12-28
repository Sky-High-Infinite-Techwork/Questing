// Keeps the pretend payments in the test site's database, so they last when its server restarts.
import { isDeepStrictEqual } from "node:util";

import type { PrismaClient } from "../../../prisma/generated/client.ts";
import { inTransaction } from "../../actions/repeat/request.ts";
import type { Hold } from "../slots.ts";
import type { Ledger } from "./ledger.ts";

/** Its table is made by server/deploy/test/test-data.ts, so only a test site has one. */
export function createDatabaseLedger(db: PrismaClient): Ledger {
  async function changeInTurn(id: string, change: (hold: Hold | null) => Hold | null) {
    return inTransaction(db, async (tx) => {
      // Locks the id and not its row, because a new hold has no row to lock yet.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"hold " + id}, 0))`;
      const [row] = await tx.$queryRaw<{ hold: Hold }[]>`
        SELECT hold FROM test_site.holds WHERE id = ${id}`;
      const before = row?.hold ?? null;
      const after = change(before);
      if (after && !isDeepStrictEqual(after, before)) {
        await tx.$executeRaw`
          INSERT INTO test_site.holds (id, hold) VALUES (${id}, ${JSON.stringify(after)}::jsonb)
          ON CONFLICT (id) DO UPDATE SET hold = excluded.hold`;
      }
      return after;
    });
  }

  return {
    change: async (id, change) => {
      let made = null as Hold | null;
      try {
        return await changeInTurn(id, (hold) => (made = change(hold)));
      } catch (error) {
        // The connection can break after the save and before its answer, so look at what is there.
        if (made && isDeepStrictEqual(await lookAgain(id), made)) return made;
        throw error;
      }
    },
  };

  /**
   * Null when the database can't be reached either. Then the first error is told, and only then
   * could something be saved after all.
   */
  function lookAgain(id: string) {
    return changeInTurn(id, (hold) => hold).catch(() => null);
  }
}
