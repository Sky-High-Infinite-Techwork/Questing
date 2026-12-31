// Emails that tell a person their number or email changed, in case it wasn't them who changed it.
import type { Prisma, PrismaClient } from "../../../prisma/generated/client.ts";
import type { JobKind } from "../../jobs/run-jobs.ts";
import { schedule } from "../../jobs/schedule.ts";
import type { Services } from "../../services/slots.ts";

const hour = 60 * 60_000;
const day = 24 * hour;

/** An email service forgets a key after a day. A repeat after that could send the email twice. */
const stopTryingMs = 23 * hour;

/** A link that ended still counts toward the limit for a day, and its address may need a notice. */
const keepEndedMs = day;

/** Until then, the app can still show which address waits and that its link ran out. */
const keepUnusedMs = 7 * day;

const numberChanged = {
  subject: "Your Questing phone number was changed",
  text: "The phone number on your Questing account was changed. You log in with the new number now.\n\nIf this wasn’t you, contact Questing support.",
};
const emailChanged = {
  subject: "Your Questing email was changed",
  text: "The email on your Questing account was changed or removed, so Questing won’t send anything else to this address.\n\nIf this wasn’t you, contact Questing support.",
};

/** The link that confirmed the email this account has now. It stays for as long as the email does. */
function findConfirmed(tx: Prisma.TransactionClient, accountId: string) {
  return tx.emailLink.findFirst({
    where: { accountId, confirmedAt: { not: null }, endedAt: null },
  });
}

/** Takes the confirmed email off the account, and tells that address. Call it in the account's turn. */
export async function endConfirmedEmail(
  tx: Prisma.TransactionClient,
  accountId: string,
  now: Date,
): Promise<void> {
  const confirmed = await findConfirmed(tx, accountId);
  if (!confirmed) return;
  await tx.emailLink.update({ where: { id: confirmed.id }, data: { endedAt: now } });
  await tx.profile.update({ where: { accountId }, data: { email: null } });
  await schedule(tx, { kind: "email_old_address", key: confirmed.id, runAt: now });
}

/** Tells the email confirmed at that moment, even if someone takes it off the account right after. */
export async function emailAboutNumber(
  tx: Prisma.TransactionClient,
  { id, accountId, changedAt }: { id: string; accountId: string; changedAt: Date },
): Promise<void> {
  const confirmed = await findConfirmed(tx, accountId);
  if (!confirmed) return;
  const key = `${id} ${confirmed.id}`;
  await schedule(tx, { kind: "email_number_changed", key, runAt: changedAt });
}

interface Setup {
  readonly db: PrismaClient;
  readonly email: Services["email"];
  readonly clock: () => Date;
}

/** An account deleted since then has no rows left here, so it gets no email. */
export function createEmailJobs({ db, email, clock }: Setup) {
  const before = (ms: number) => new Date(clock().getTime() - ms);
  const findLink = (id: string) => db.emailLink.findUnique({ where: { id } });

  return {
    email_old_address: {
      run: async (linkId) => {
        const link = await findLink(linkId);
        if (!link?.endedAt || link.endedAt <= before(stopTryingMs)) return;
        await email.send(`email-changed-${linkId}`, { to: link.address, ...emailChanged });
      },
    },
    email_number_changed: {
      run: async (key) => {
        const [changeId = "", linkId = ""] = key.split(" ");
        const change = await db.numberChange.findUnique({ where: { id: changeId } });
        if (!change || change.changedAt <= before(stopTryingMs)) return;
        const link = await findLink(linkId);
        if (!link) return;
        await email.send(`number-changed-${changeId}`, { to: link.address, ...numberChanged });
      },
    },
    forget_old_emails: {
      every: day,
      run: async () => {
        await db.emailLink.deleteMany({
          where: {
            OR: [
              { endedAt: { lte: before(keepEndedMs) } },
              { confirmedAt: null, expiresAt: { lte: before(keepUnusedMs) } },
            ],
          },
        });
      },
    },
  } satisfies Record<string, JobKind>;
}
