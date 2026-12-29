// The mark a closed account leaves, so its number can't start a new account.
import { createHmac } from "node:crypto";

import type { Prisma } from "../../../prisma/generated/client.ts";

/**
 * Always the same for one number. There are few enough phone numbers to try them all, so the mark
 * needs a secret key that is not in the database.
 */
export function markNumber(phone: string, key: string): string {
  return createHmac("sha256", key).update(phone).digest("base64");
}

/** Whether an admin closed the account that had this number. */
export async function isNumberClosed(
  tx: Prisma.TransactionClient,
  phone: string,
  key: string | undefined,
): Promise<boolean> {
  if (key) return (await tx.standing.count({ where: { numberMark: markNumber(phone, key) } })) > 0;
  // Nothing can be closed without the key, so there are marks here only if the key was lost.
  if ((await tx.standing.count({ where: { numberMark: { not: null } } })) === 0) return false;
  throw new Error("QUESTING_NUMBER_KEY is missing, so closed numbers can't be checked");
}
