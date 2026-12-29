// Closing the account of someone the ID check found to be under 18.
import type { PrismaClient } from "../../../prisma/generated/client.ts";
import { takeTurn } from "../codes.ts";

/**
 * Deletes everything personal and signs out every phone. Only the empty account row stays, marked
 * deleted. The number is free again, so they can sign up when they are old enough.
 */
export function closeAccount(
  db: PrismaClient,
  { accountId, phone }: { accountId: string; phone: string },
  now: Date,
): Promise<void> {
  // In the number's turn, so logging in at the same moment can't leave a phone signed in.
  return takeTurn(db, phone, async (tx) => {
    const { count } = await tx.profile.deleteMany({ where: { accountId } });
    // Already closed. The number may belong to a new sign-up by now, so leave its codes alone.
    if (count === 0) return;
    await tx.session.deleteMany({ where: { accountId } });
    await tx.loginCode.deleteMany({ where: { phone } });
    // A saved request can hold what the person typed.
    await tx.actionRequest.deleteMany({ where: { accountId } });
    await tx.waitlistEntry.deleteMany({ where: { phone } });
    // Being under 18 is not what a pause was about. Only a closing by an admin leaves something.
    await tx.standing.deleteMany({ where: { accountId, closedAt: null } });
    await tx.standing.updateMany({
      where: { accountId },
      data: {
        side: null,
        sideSentAt: null,
        appeal: null,
        appealedAt: null,
        appealAdminId: null,
        appealDecidedAt: null,
      },
    });
    await tx.account.update({ where: { id: accountId }, data: { deletedAt: now } });
  });
}
