// Signing up and logging in with a texted code.
import * as contracts from "@questing/shared/actions/accounts";

import type { PrismaClient } from "../../prisma/generated/client.ts";
import { registerActions, type RegisteredActions } from "../actions/handlers.ts";
import type { Services } from "../services/slots.ts";
import { checkCode, deleteOldCodes, makeCode, takeTurn } from "./codes.ts";
import { startSession } from "./sessions.ts";
import { isNumberClosed } from "./standing/number-mark.ts";

interface Setup {
  readonly db: PrismaClient;
  readonly sms: Services["sms"];
  readonly clock: () => Date;
  /** The secret for the marks that closed accounts leave. */
  readonly numberKey?: string | undefined;
}

const numberTaken = {
  ok: false,
  code: "number_taken",
  message: "That number already has an account. Log in instead.",
} as const;
const numberClosed = {
  ok: false,
  code: "number_closed",
  message: "We closed the account that had this number, so it can’t be used to sign up again.",
} as const;
const unknownNumber = {
  ok: false,
  code: "unknown_number",
  message: "We don’t have an account with that number. Sign up instead.",
} as const;
const badCode = {
  wrong: {
    ok: false,
    code: "wrong_code",
    message: "That code isn’t right. Check it and try again.",
  },
  expired: {
    ok: false,
    code: "code_expired",
    message: "That code no longer works. Send a new one.",
  },
} as const;
const tooManyCodes = {
  ok: false,
  code: "too_many_tries",
  message: "Too many tries. Wait a bit and try again.",
} as const;
const textNotSent = {
  ok: false,
  code: "text_not_sent",
  message: "We couldn’t text you. Try again.",
} as const;

export function createAccountActions({ db, sms, clock, numberKey }: Setup): RegisteredActions {
  async function textCode(phone: string) {
    await deleteOldCodes(db, clock());
    const made = await takeTurn(db, phone, (tx) => makeCode(tx, phone, clock()));
    if (!made) return tooManyCodes;
    try {
      await sms.sendCode(phone, made.code);
    } catch {
      // The reason can hold the phone number, so it stays out of the log.
      console.error("A login code could not be texted");
      await db.loginCode.deleteMany({ where: { id: made.id } });
      return textNotSent;
    }
    return { ok: true, data: { expiresAt: made.expiresAt.toISOString() } } as const;
  }

  return registerActions(contracts, {
    requestSignUpCode: {
      who: "anyone",
      kind: "safe",
      run: async ({ phone }) =>
        (await db.profile.findUnique({ where: { phone } })) ? numberTaken : textCode(phone),
    },
    requestLogInCode: {
      who: "anyone",
      kind: "safe",
      run: async ({ phone }) =>
        (await db.profile.findUnique({ where: { phone } })) ? textCode(phone) : unknownNumber,
    },
    signUp: {
      who: "anyone",
      kind: "safe",
      run: ({ firstName, lastName, phone, code }) =>
        takeTurn(db, phone, async (tx) => {
          const now = clock();
          const checked = await checkCode(tx, phone, code, now);
          if (checked !== "right") return badCode[checked];
          // The first try may have worked and its answer got lost. The code proves it is their number.
          const existing = await tx.profile.findUnique({ where: { phone } });
          if (!existing && (await isNumberClosed(tx, phone, numberKey))) return numberClosed;
          const accountId =
            existing?.accountId ??
            (
              await tx.account.create({
                data: { createdAt: now, profile: { create: { firstName, lastName, phone } } },
              })
            ).id;
          return { ok: true, data: await startSession(tx, accountId, now) };
        }),
    },
    logIn: {
      who: "anyone",
      kind: "safe",
      run: ({ phone, code }) =>
        takeTurn(db, phone, async (tx) => {
          const now = clock();
          const checked = await checkCode(tx, phone, code, now);
          if (checked !== "right") return badCode[checked];
          const profile = await tx.profile.findUnique({ where: { phone } });
          if (!profile) return unknownNumber;
          return { ok: true, data: await startSession(tx, profile.accountId, now) };
        }),
    },
  });
}
