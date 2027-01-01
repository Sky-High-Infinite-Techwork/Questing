// Adding, confirming and removing the email. Questing never emails one that isn't confirmed, except
// for the link that confirms it.
import * as contracts from "@questing/shared/actions/contact";

import type { Prisma, PrismaClient } from "../../../prisma/generated/client.ts";
import { registerActions, type RegisteredActions } from "../../actions/handlers.ts";
import { refuse } from "../../actions/refuse.ts";
import type { Services } from "../../services/slots.ts";
import { takeAccountTurn } from "../codes.ts";
import { tooManyTries } from "../send-code.ts";
import { hashSecret, makeSecret } from "../sessions.ts";
import { endConfirmedEmail } from "./email-notices.ts";

const hour = 60 * 60_000;
const day = 24 * hour;

const linkLifetime = day;
const linksPerHour = 5;
const linksPerDay = 10;

const done = { ok: true, data: {} } as const;
const emailNotSent = {
  ok: false,
  code: "email_not_sent",
  message: "We couldn’t email you. Try again.",
} as const;
const linkExpired = {
  ok: false,
  code: "link_expired",
  message: "This link no longer works. Send a new one from the app.",
} as const;

interface Setup {
  readonly db: PrismaClient;
  readonly email: Services["email"];
  readonly clock: () => Date;
  /** Where people reach this server. Without it there is no link to send. */
  readonly publicUrl?: string | undefined;
}

export function createEmailActions({ db, email, clock, publicUrl }: Setup): RegisteredActions {
  return registerActions(contracts, {
    loadMyNumberAndEmail: {
      who: "signed_in",
      kind: "read",
      run: async (_, { accountId }) => {
        const profile = await db.profile.findUnique({
          where: { accountId },
          include: { account: { include: { emailLinks: { where: isWaiting } } } },
        });
        if (!profile) return refuse("not_signed_in");
        const { phone, email: confirmed, account } = profile;
        const [waiting] = account.emailLinks;
        const unconfirmedEmail = waiting
          ? { address: waiting.address, linkExpiresAt: waiting.expiresAt.toISOString() }
          : null;
        return { ok: true, data: { phone, email: confirmed, unconfirmedEmail } };
      },
    },
    // An account closed by an admin can use the rest of these too, or its owner could never get
    // their data, which only goes to a confirmed email.
    setEmail: {
      who: "signed_in",
      kind: "safe",
      run: async ({ email: address }, { accountId }) => {
        if (!publicUrl) return emailNotSent;
        const token = makeSecret();
        const made = await takeAccountTurn(db, accountId, async (tx) => {
          const now = clock();
          if (await isConfirmed(tx, accountId, address)) {
            await endWaiting(tx, accountId, now);
            return "confirmed already";
          }
          if (await hadTooMany(tx, accountId, address, now)) return "too many";
          await endWaiting(tx, accountId, now);
          return tx.emailLink.create({
            data: {
              accountId,
              address,
              tokenHash: hashSecret(token),
              createdAt: now,
              expiresAt: new Date(now.getTime() + linkLifetime),
            },
          });
        });
        if (!made) return refuse("not_signed_in");
        if (made === "confirmed already") return done;
        if (made === "too many") return tooManyTries;
        try {
          await email.send(`confirm-email-${made.id}`, {
            to: address,
            subject: "Confirm your email for Questing",
            text: linkWords(publicUrl, token),
          });
          return done;
        } catch {
          // The reason can hold the address, so it stays out of the log.
          console.error("A link to confirm an email could not be sent");
          // It still counts toward the limit, because it may have been sent.
          await db.emailLink.updateMany({
            where: { id: made.id, ...isWaiting },
            data: { endedAt: clock() },
          });
          return emailNotSent;
        }
      },
    },
    confirmEmail: {
      who: "anyone",
      kind: "safe",
      run: async ({ linkToken }) => {
        const where = { tokenHash: hashSecret(linkToken) };
        const opened = await db.emailLink.findUnique({ where });
        if (!opened) return linkExpired;
        const { accountId, address } = opened;
        const answer = await takeAccountTurn(db, accountId, async (tx) => {
          const now = clock();
          const link = await tx.emailLink.findUnique({ where });
          if (!link || link.endedAt) return linkExpired;
          // Opened twice, or the first answer got lost.
          if (link.confirmedAt) return done;
          if (link.expiresAt <= now) return linkExpired;
          await endConfirmedEmail(tx, accountId, now);
          await tx.emailLink.update({ where, data: { confirmedAt: now } });
          await tx.profile.update({ where: { accountId }, data: { email: address } });
          return done;
        });
        return answer ?? linkExpired;
      },
    },
    removeEmail: {
      who: "signed_in",
      kind: "safe",
      run: async (_, { accountId }) => {
        const removed = await takeAccountTurn(db, accountId, async (tx) => {
          const now = clock();
          await endWaiting(tx, accountId, now);
          await endConfirmedEmail(tx, accountId, now);
          return done;
        });
        return removed ?? refuse("not_signed_in");
      },
    },
  });
}

const isWaiting = { confirmedAt: null, endedAt: null };

async function endWaiting(tx: Prisma.TransactionClient, accountId: string, now: Date) {
  await tx.emailLink.updateMany({ where: { accountId, ...isWaiting }, data: { endedAt: now } });
}

async function isConfirmed(tx: Prisma.TransactionClient, accountId: string, address: string) {
  return (await tx.profile.count({ where: { accountId, email: address } })) > 0;
}

/** Counted for the address too, so many accounts together can't fill one person's inbox. */
async function hadTooMany(
  tx: Prisma.TransactionClient,
  accountId: string,
  address: string,
  now: Date,
): Promise<boolean> {
  // One at a time for each address. It always comes after the account's own turn, so no two requests
  // can wait for each other.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${address}, 0))`;
  for (const whose of [{ accountId }, { address }]) {
    const recent = await tx.emailLink.findMany({
      where: { ...whose, createdAt: { gt: new Date(now.getTime() - day) } },
      select: { createdAt: true },
    });
    const inLastHour = recent.filter(({ createdAt }) => createdAt.getTime() > now.getTime() - hour);
    if (recent.length >= linksPerDay || inLastHour.length >= linksPerHour) return true;
  }
  return false;
}

/** The token comes after a #, which a browser never sends, so no server or log on the way sees it. */
function linkWords(publicUrl: string, token: string): string {
  const link = new URL("/confirm-email", publicUrl);
  link.hash = token;
  return `Open this link to confirm your email for Questing. It works for 24 hours.

${link.href}

If you didn’t ask for this, you can ignore it. We won’t email you again unless you confirm.`;
}
