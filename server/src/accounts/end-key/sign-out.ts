// Signing out: ends one session, by the sign-in on the request or by the end key the phone kept.
import * as contracts from "@questing/shared/actions/settings";

import type { PrismaClient } from "../../../prisma/generated/client.ts";
import { registerActions, type RegisteredActions } from "../../actions/handlers.ts";
import { refuse } from "../../actions/refuse.ts";
import { hashSecret } from "../sessions.ts";

export function createSignOutActions(db: PrismaClient): RegisteredActions {
  return registerActions(contracts, {
    signOut: {
      who: "signed_in_or_not",
      kind: "safe",
      run: async ({ endKey }, person) => {
        // Someone else may be signed in on this phone by now, so a key never touches their session.
        if (endKey !== undefined) {
          // Used, unknown and good keys all get the same answer, so no one can test a key.
          await db.session.deleteMany({ where: { endKeyHash: hashSecret(endKey) } });
          return { ok: true, data: {} };
        }
        if (!person) return refuse("not_signed_in");
        await db.session.deleteMany({ where: { id: person.sessionId } });
        return { ok: true, data: {} };
      },
    },
  });
}
