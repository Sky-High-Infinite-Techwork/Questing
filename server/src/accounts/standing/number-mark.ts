// The mark a closed account leaves, so its number can't start a new account.
import { createHmac } from "node:crypto";

/**
 * Always the same for one number. There are few enough phone numbers to try them all, so the mark
 * needs a secret key that is not in the database.
 */
export function markNumber(phone: string, key: string): string {
  return createHmac("sha256", key).update(phone).digest("base64");
}
