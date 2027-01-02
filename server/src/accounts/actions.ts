// Signing up and logging in with a texted code.
import * as contracts from "@questing/shared/actions/accounts";

import type { PrismaClient } from "../../prisma/generated/client.ts";
import { registerActions, type RegisteredActions } from "../actions/handlers.ts";
import { listName, refuseName } from "../content-check/names.ts";
import type { Services } from "../services/slots.ts";
import { checkCode, deleteOldCodes, makeCode, takeTurn } from "./codes.ts";
import { badCode, sendCode } from "./send-code.ts";
import { startSession } from "./sessions.ts";
import { isNumberClosed } from "./standing/number-mark.ts";

interface Setup {
  readonly db: PrismaClient;
  readonly sms: Services["sms"];
  readonly clock: () => Date;
  /** The secret for the marks that closed accounts leave. */
  readonly numberKey?: string | undefined;
  /** The secret for the marks of words an admin looked at. */
  readonly wordKey?: string | undefined;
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
export function createAccountActions({
  db,
  sms,
  clock,
  numberKey,
  wordKey,
}: Setup): RegisteredActions {
  async function textCode(phone: string) {
    await deleteOldCodes(db, clock());
    const made = await takeTurn(db, phone, (tx) => makeCode(tx, phone, clock()));
    return sendCode({ db, sms }, phone, made);
  }

  return registerActions(contracts, {
    requestSignUpCode: {
      who: "anyone",
      kind: "safe",
      // The name comes before the text, so nobody pays for a code they can't use.
      run: async ({ phone, ...name }) =>
        (await db.profile.findUnique({ where: { phone } }))
          ? numberTaken
          : (refuseName(name) ?? textCode(phone)),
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
      run: ({ firstName, lastName, nameIsReal, phone, code, phoneModel }) =>
        takeTurn(db, phone, async (tx) => {
          const now = clock();
          // Before the code is looked at, so the same code still works with another name.
          const refused = refuseName({ firstName, lastName, nameIsReal });
          if (refused) return refused;
          const checked = await checkCode(tx, phone, code, now);
          if (checked !== "right") return badCode[checked];
          // The first try may have worked and its answer got lost. The code proves it is their number.
          const existing = await tx.profile.findUnique({ where: { phone } });
          if (!existing && (await isNumberClosed(tx, phone, numberKey))) return numberClosed;
          if (existing) {
            return { ok: true, data: await startSession(tx, existing.accountId, now, phoneModel) };
          }
          const { id: accountId } = await tx.account.create({
            data: { createdAt: now, profile: { create: { firstName, lastName, phone } } },
          });
          await listName(tx, { accountId, firstName, lastName, now, wordKey });
          return { ok: true, data: await startSession(tx, accountId, now, phoneModel) };
        }),
    },
    logIn: {
      who: "anyone",
      kind: "safe",
      run: ({ phone, code, phoneModel }) =>
        takeTurn(db, phone, async (tx) => {
          const now = clock();
          const checked = await checkCode(tx, phone, code, now);
          if (checked !== "right") return badCode[checked];
          const profile = await tx.profile.findUnique({ where: { phone } });
          if (!profile) return unknownNumber;
          return { ok: true, data: await startSession(tx, profile.accountId, now, phoneModel) };
        }),
    },
  });
}
