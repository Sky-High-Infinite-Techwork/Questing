// Where a person is signed in, and signing out a phone they no longer have.
import * as contracts from "@questing/shared/actions/contact";

import type { PrismaClient } from "../../../prisma/generated/client.ts";
import { registerActions, type RegisteredActions } from "../../actions/handlers.ts";
import { stillSignedIn } from "../sessions.ts";

const isThisPhone = {
  ok: false,
  code: "is_this_phone",
  message: "That’s the phone you’re using. Use Sign out instead.",
} as const;

interface Setup {
  readonly db: PrismaClient;
  readonly clock: () => Date;
}

export function createPhoneActions({ db, clock }: Setup): RegisteredActions {
  return registerActions(contracts, {
    loadMyPhones: {
      who: "signed_in",
      kind: "read",
      run: async (_input, { accountId, sessionId }) => {
        const sessions = await db.session.findMany({
          where: { accountId, lastUsedAt: stillSignedIn(clock()) },
          select: { id: true, phoneModel: true, town: true, lastUsedAt: true },
          orderBy: [{ lastUsedAt: "desc" }, { id: "asc" }],
        });
        const phones = sessions.map(({ id, phoneModel, town, lastUsedAt }) => ({
          id,
          isThisPhone: id === sessionId,
          model: phoneModel,
          town,
          lastUsedAt: lastUsedAt.toISOString(),
        }));
        // The sort keeps the order of the others.
        phones.sort((a, b) => Number(b.isThisPhone) - Number(a.isThisPhone));
        return { ok: true, data: { phones } };
      },
    },
    signOutPhone: {
      who: "signed_in",
      kind: "safe",
      run: async ({ phoneId }, { accountId, sessionId }) => {
        if (phoneId === sessionId) return isThisPhone;
        // Someone else's, an ended one and a good one all get the same answer, so no one can test an id.
        await db.session.deleteMany({ where: { id: phoneId, accountId } });
        return { ok: true, data: {} };
      },
    },
  });
}
