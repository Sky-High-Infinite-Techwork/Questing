// The one server check for actions a paused person may not do: posting, offering, booking and claiming.
import { accountStanding } from "@questing/shared/standing";

import type { Prisma } from "../../../prisma/generated/client.ts";
import { refuse } from "../../actions/refuse.ts";

const { fine, paused, closed } = accountStanding.enum;

const accountPaused = {
  ok: false,
  code: "account_paused",
  message: "Your account is paused. Your account page says why.",
} as const;

/** The pause or closing that is still going, if there is one. The database allows only one. */
export function findStanding(from: Prisma.TransactionClient, accountId: string) {
  return from.standing.findFirst({ where: { accountId, endedAt: null } });
}

/** Whether this account is fine, paused or closed right now. */
export async function readStanding(from: Prisma.TransactionClient, accountId: string) {
  const standing = await findStanding(from, accountId);
  if (!standing) return fine;
  return standing.closedAt ? closed : paused;
}

/**
 * The refusal to send back when this account is paused or closed, or null when it is fine:
 * `const refusal = await refuseWhenPaused(tx, accountId); if (refusal) return refusal;`
 * Lock the person's Account row before you ask, as pausing and closing do, so neither can slip in
 * between. Ask right after the ID check, and answer a repeat of something already done before both.
 */
export async function refuseWhenPaused(tx: Prisma.TransactionClient, accountId: string) {
  const standing = await readStanding(tx, accountId);
  if (standing === fine) return null;
  // The server refuses a closed account before any action runs. This one closed since then.
  return standing === closed ? refuse("account_closed") : accountPaused;
}
