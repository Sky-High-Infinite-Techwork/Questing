// Closing the account of someone the ID check found to be under 18.
import type { PrismaClient } from "../../../prisma/generated/client.ts";
import { takeAccountTurn } from "../codes.ts";

/**
 * Deletes everything personal and signs out every phone. Only the empty account row stays, marked
 * deleted. The number is free again, so they can sign up when they are old enough.
 */
export async function closeAccount(db: PrismaClient, accountId: string, now: Date): Promise<void> {
  // In the number's turn, so logging in at the same moment can't leave a phone signed in.
  // An account that is closed already has no number, so nothing here runs twice.
  await takeAccountTurn(db, accountId, async (tx, phone) => {
    await tx.profile.deleteMany({ where: { accountId } });
    await tx.session.deleteMany({ where: { accountId } });
    await tx.loginCode.deleteMany({ where: { OR: [{ phone }, { accountId }] } });
    await tx.numberChange.deleteMany({ where: { accountId } });
    await tx.emailLink.deleteMany({ where: { accountId } });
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
