// What a paused or closed person can load and send: why, their side, and the one appeal.
import * as contracts from "@questing/shared/actions/standing";

import type { PrismaClient } from "../../../prisma/generated/client.ts";
import { registerActions, type RegisteredActions } from "../../actions/handlers.ts";
import { findStanding, readStanding } from "./refuse-when-paused.ts";

const notPaused = {
  ok: false,
  code: "not_paused",
  message: "Your account isn’t paused right now.",
} as const;
const alreadySent = {
  ok: false,
  code: "already_sent",
  message: "You already sent your side.",
} as const;
const notClosed = {
  ok: false,
  code: "not_closed",
  message: "Your account isn’t closed.",
} as const;
const alreadyAppealed = {
  ok: false,
  code: "already_appealed",
  message: "You already appealed this.",
} as const;

export function createStandingActions(db: PrismaClient): RegisteredActions {
  return registerActions(contracts, {
    loadMyStanding: {
      who: "signed_in",
      kind: "read",
      run: async (_input, { accountId }) => {
        const found = await findStanding(db, accountId);
        if (!found) return { ok: true, data: { standing: "fine" } };
        const { pausedAt, pauseReason, pauseWhy, side, sideSentAt } = found;
        const { closedAt, closeReason, closeWhy, appeal, appealedAt, appealDecidedAt } = found;
        if (closedAt && closeReason && closeWhy !== null) {
          return {
            ok: true,
            data: {
              standing: "closed",
              reason: closeReason,
              why: closeWhy,
              closedAt: closedAt.toISOString(),
              appeal:
                appeal !== null && appealedAt
                  ? {
                      words: appeal,
                      sentAt: appealedAt.toISOString(),
                      decidedAt: appealDecidedAt?.toISOString() ?? null,
                    }
                  : null,
            },
          };
        }
        if (pausedAt && pauseReason && pauseWhy !== null) {
          return {
            ok: true,
            data: {
              standing: "paused",
              reason: pauseReason,
              why: pauseWhy,
              pausedAt: pausedAt.toISOString(),
              side:
                side !== null && sideSentAt
                  ? { words: side, sentAt: sideSentAt.toISOString() }
                  : null,
            },
          };
        }
        throw new TypeError("The database let in a standing that is neither paused nor closed");
      },
    },
    // Both of these save in one step, so two phones or an admin at the same moment can't undo a rule.
    tellYourSide: {
      who: "signed_in",
      kind: "write",
      run: async ({ words }, { accountId }, { tx, arrivedAt }) => {
        const { count } = await tx.standing.updateMany({
          where: { accountId, endedAt: null, closedAt: null, sideSentAt: null },
          data: { side: words, sideSentAt: arrivedAt },
        });
        if (count === 1) return { ok: true, data: { sentAt: arrivedAt.toISOString() } };
        return (await readStanding(tx, accountId)) === "paused" ? alreadySent : notPaused;
      },
    },
    appealClosing: {
      who: "signed_in",
      kind: "write",
      run: async ({ words }, { accountId }, { tx, arrivedAt }) => {
        const { count } = await tx.standing.updateMany({
          where: { accountId, endedAt: null, closedAt: { not: null }, appealedAt: null },
          data: { appeal: words, appealedAt: arrivedAt },
        });
        if (count === 1) return { ok: true, data: { sentAt: arrivedAt.toISOString() } };
        return (await readStanding(tx, accountId)) === "closed" ? alreadyAppealed : notClosed;
      },
    },
  });
}
