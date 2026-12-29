// The contracts for a paused or closed account: why, the person's side, and the one appeal.
import { z } from "zod";

import { defineAction } from "../action.ts";
import { standingReason } from "../choices.ts";
import { moment, words } from "../fields.ts";
import { accountStanding } from "../standing.ts";

/** What the person writes. A few letters would use up their one try for nothing. */
const whatHappened = words(1000).min(10);
const sent = z.object({ words: z.string(), sentAt: moment });
const { fine, paused, closed } = accountStanding.enum;

/** Why the account is paused or closed, and what the person has sent about it. */
export const loadMyStanding = defineAction({
  input: z.object({}),
  output: z.discriminatedUnion("standing", [
    z.object({ standing: z.literal(fine) }),
    z.object({
      standing: z.literal(paused),
      reason: standingReason,
      /** Written by the admin for this person. */
      why: z.string(),
      pausedAt: moment,
      side: sent.nullable(),
    }),
    z.object({
      standing: z.literal(closed),
      reason: standingReason,
      why: z.string(),
      closedAt: moment,
      /** Once it is decided and the account is still closed, that is final. */
      appeal: sent.extend({ decidedAt: moment.nullable() }).nullable(),
    }),
  ]),
  failures: [],
});

/** Sends the person's side of it once, before an admin decides about a paused account. */
export const tellYourSide = defineAction({
  input: z.object({ words: whatHappened }),
  output: z.object({ sentAt: moment }),
  failures: ["not_paused", "already_sent"],
});

/** The one appeal. A different admin than the one who closed the account decides it. */
export const appealClosing = defineAction({
  input: z.object({ words: whatHappened }),
  output: z.object({ sentAt: moment }),
  failures: ["not_closed", "already_appealed"],
});
