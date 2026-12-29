// Pausing an account, closing it, and opening it again. Only an admin can.
import type { StandingReason } from "@questing/shared/choices";
import { words } from "@questing/shared/fields";

import type { Prisma, PrismaClient } from "../../../prisma/generated/client.ts";
import { inTransaction } from "../../actions/repeat/request.ts";
import { takeTurn } from "../codes.ts";
import { markNumber } from "./number-mark.ts";
import { findStanding } from "./refuse-when-paused.ts";

/** Takes down the person's posts that have nobody booked. Booked jobs carry on. */
export type EndOpenPosts = (
  tx: Prisma.TransactionClient,
  posterId: string,
  because: "account_closed",
) => Promise<void>;

const whyWords = words(1000);

interface Setup {
  readonly db: PrismaClient;
  readonly clock: () => Date;
  /** The secret for number marks. Without it no account can be closed. */
  readonly numberKey: string | undefined;
  readonly endOpenPosts: EndOpenPosts;
}

interface Change {
  readonly accountId: string;
  readonly adminId: string;
}

interface Why extends Change {
  readonly reason: StandingReason;
  /** The person reads these words. */
  readonly why: string;
}

type Work = (tx: Prisma.TransactionClient) => Promise<Changed>;

/** "already" means it was like that before. "not_allowed" is anyone but an admin who may decide this. */
type Changed = "done" | "already" | "no_account" | "not_allowed";

export function createStandingChanges({ db, clock, numberKey, endOpenPosts }: Setup) {
  /**
   * Locks the account before any other row, and so does an action that asks refuseWhenPaused. A post
   * or a booking then either finishes first or sees the change. Other rows can still point at the account.
   */
  function change(
    { accountId, adminId }: Change,
    work: (tx: Prisma.TransactionClient, now: Date) => Promise<Changed>,
    run = (all: Work) => inTransaction(db, all),
  ): Promise<Changed> {
    return run(async (tx) => {
      const locked = await tx.$queryRaw<unknown[]>`
        SELECT 1 FROM "Account" WHERE "id" = ${accountId}::uuid FOR NO KEY UPDATE`;
      if (locked.length === 0) return "no_account";
      const admin = await tx.account.count({
        where: {
          id: adminId,
          isAdmin: true,
          deletedAt: null,
          standings: { none: { endedAt: null } },
        },
      });
      if (admin === 0 || adminId === accountId) return "not_allowed";
      return work(tx, clock());
    });
  }

  /** Null once the account is deleted. */
  const findProfile = (from: Prisma.TransactionClient, accountId: string) =>
    from.profile.findUnique({ where: { accountId }, select: { phone: true } });

  return {
    pause: ({ reason, why, ...who }: Why) =>
      change(who, async (tx, now) => {
        const { accountId, adminId } = who;
        if (!(await findProfile(tx, accountId))) return "no_account";
        if (await findStanding(tx, accountId)) return "already";
        await tx.standing.create({
          data: {
            accountId,
            pausedAt: now,
            pausedById: adminId,
            pauseReason: reason,
            pauseWhy: whyWords.parse(why),
          },
        });
        return "done";
      }),

    /** The person stays signed in, so they can read why and appeal. */
    async close({ reason, why, ...who }: Why): Promise<Changed> {
      const { accountId, adminId } = who;
      const work = async (tx: Prisma.TransactionClient, now: Date): Promise<Changed> => {
        if (!numberKey) throw new Error("Set QUESTING_NUMBER_KEY before closing an account");
        // Looked up again, because the account can be deleted while this waits.
        const profile = await findProfile(tx, accountId);
        if (!profile) return "no_account";
        const standing = await findStanding(tx, accountId);
        if (standing?.closedAt) return "already";
        const closing = {
          closedAt: now,
          closedById: adminId,
          closeReason: reason,
          closeWhy: whyWords.parse(why),
          numberMark: markNumber(profile.phone, numberKey),
        };
        if (standing) await tx.standing.update({ where: { id: standing.id }, data: closing });
        else await tx.standing.create({ data: { accountId, ...closing } });
        // They must not be texted that Questing has opened in their town.
        await tx.waitlistEntry.deleteMany({ where: { phone: profile.phone } });
        await endOpenPosts(tx, accountId, "account_closed");
        return "done";
      };
      // In the number's turn, so joining the waitlist at the same moment can't put it back.
      const number = await findProfile(db, accountId);
      if (!number) return change(who, work);
      return change(who, work, (all) => takeTurn(db, number.phone, all));
    },

    /** Ends a pause or a closing. If an appeal is waiting, this is its answer. */
    open: (who: Change) =>
      change(who, async (tx, now) => {
        const { accountId, adminId } = who;
        const standing = await findStanding(tx, accountId);
        if (!standing) return "already";
        const answersAppeal = standing.appealedAt !== null && standing.appealDecidedAt === null;
        // Someone who had no part in the pause or the closing looks at an appeal.
        const tookPart = [standing.pausedById, standing.closedById].includes(adminId);
        if (answersAppeal && tookPart) return "not_allowed";
        await tx.standing.update({
          where: { id: standing.id },
          data: {
            endedAt: now,
            endedById: adminId,
            numberMark: null,
            ...(answersAppeal && { appealAdminId: adminId, appealDecidedAt: now }),
          },
        });
        return "done";
      }),
  };
}
