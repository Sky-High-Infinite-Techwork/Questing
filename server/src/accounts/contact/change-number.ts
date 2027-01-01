// Changing the phone number, which is what a person logs in with, and telling its owner.
import * as contracts from "@questing/shared/actions/contact";

import type { PrismaClient } from "../../../prisma/generated/client.ts";
import { registerActions, type RegisteredActions } from "../../actions/handlers.ts";
import { refuse } from "../../actions/refuse.ts";
import type { JobKind } from "../../jobs/run-jobs.ts";
import { schedule } from "../../jobs/schedule.ts";
import type { Services } from "../../services/slots.ts";
import { checkCode, deleteOldCodes, makeCode, takeAccountTurn } from "../codes.ts";
import { badCode, sendCode } from "../send-code.ts";
import { isNumberClosed } from "../standing/number-mark.ts";
import { readStanding } from "../standing/refuse-when-paused.ts";
import { emailAboutNumber } from "./email-notices.ts";

const day = 24 * 60 * 60_000;

/** Long enough for the owner to notice the text and for support to undo a change they didn't make. */
const keepOldNumberMs = 30 * day;

/**
 * Whoever has the old number now may be a stranger, so this names no one and gives no way in. It
 * has no link either, because a text with a link is what a scam looks like.
 */
const oldNumberWords =
  "Questing: The phone number on an account was changed, so this number no longer logs in to it. If this wasn’t you, contact Questing support.";

const sameNumber = {
  ok: false,
  code: "same_number",
  message: "That’s already your number.",
} as const;
const numberTaken = {
  ok: false,
  code: "number_taken",
  message: "That number is on another account. Use a different one.",
} as const;
const numberClosed = {
  ok: false,
  code: "number_closed",
  message: "We closed the account that had this number, so it can’t be used again.",
} as const;

interface Setup {
  readonly db: PrismaClient;
  readonly sms: Services["sms"];
  readonly clock: () => Date;
  /** The secret for the marks that closed accounts leave. */
  readonly numberKey?: string | undefined;
}

export function createNumberActions({ db, sms, clock, numberKey }: Setup): RegisteredActions {
  const hasAccount = async (phone: string) => (await db.profile.count({ where: { phone } })) > 0;

  return registerActions(contracts, {
    requestNumberCode: {
      who: "signed_in",
      kind: "safe",
      run: async ({ phone }, { accountId }) => {
        const profile = await db.profile.findUnique({ where: { accountId } });
        if (!profile) return refuse("not_signed_in");
        if (profile.phone === phone) return sameNumber;
        if (await hasAccount(phone)) return numberTaken;
        await deleteOldCodes(db, clock());
        const turn = await takeAccountTurn(
          db,
          accountId,
          async (tx) => ({ made: await makeCode(tx, phone, clock(), accountId) }),
          phone,
        );
        return turn ? sendCode({ db, sms }, phone, turn.made) : refuse("not_signed_in");
      },
    },
    changeNumber: {
      who: "signed_in",
      kind: "safe",
      run: async ({ phone, code }, { accountId }) => {
        const changed = await takeAccountTurn(
          db,
          accountId,
          async (tx, oldPhone) => {
            // The first try may have worked and its answer got lost.
            if (oldPhone === phone) return { ok: true, data: {} } as const;
            // The server refuses a closed account before any action runs. This one closed since then.
            if ((await readStanding(tx, accountId)) === "closed") return refuse("account_closed");
            const now = clock();
            const checked = await checkCode(tx, phone, code, now, accountId);
            if (checked !== "right") return badCode[checked];
            if ((await tx.profile.count({ where: { phone } })) > 0) return numberTaken;
            if (await isNumberClosed(tx, phone, numberKey)) return numberClosed;

            await tx.profile.update({ where: { accountId }, data: { phone } });
            // They still want to hear when Questing opens in their town, on the number they have now.
            await tx.waitlistEntry.deleteMany({ where: { phone } });
            await tx.waitlistEntry.updateMany({ where: { phone: oldPhone }, data: { phone } });
            const change = await tx.numberChange.create({
              data: { accountId, oldPhone, changedAt: now },
            });
            await schedule(tx, { kind: "text_old_number", key: change.id, runAt: now });
            await emailAboutNumber(tx, change);
            return { ok: true, data: {} } as const;
          },
          phone,
        );
        return changed ?? refuse("not_signed_in");
      },
    },
  });
}

export function createNumberJobs({ db, sms, clock }: Omit<Setup, "numberKey">) {
  return {
    text_old_number: {
      run: async (changeId) => {
        const change = await db.numberChange.findUnique({ where: { id: changeId } });
        if (change) await sms.sendNotice(change.oldPhone, oldNumberWords);
      },
    },
    forget_old_numbers: {
      every: day,
      run: async () => {
        const before = new Date(clock().getTime() - keepOldNumberMs);
        await db.numberChange.deleteMany({ where: { changedAt: { lte: before } } });
      },
    },
  } satisfies Record<string, JobKind>;
}
