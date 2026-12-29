// The one server check for actions that need a verified ID. Every section uses it.
import type { Prisma } from "../../prisma/generated/client.ts";

const notVerified = {
  ok: false,
  code: "id_not_verified",
  message: "Verify your ID first.",
} as const;

/**
 * The refusal to send back when this account has no verified ID, or null when it does:
 * `const refusal = await refuseWithoutId(tx, accountId); if (refusal) return refusal;`
 * Answer a repeat of something already done before you ask this.
 */
export async function refuseWithoutId(
  tx: Prisma.TransactionClient,
  accountId: string,
): Promise<typeof notVerified | null> {
  // Only the date counts. A provider and reference without one is a check that was only started.
  const verified = await tx.profile.count({ where: { accountId, idVerifiedAt: { not: null } } });
  return verified === 0 ? notVerified : null;
}
