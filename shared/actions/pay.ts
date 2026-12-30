// The contracts for paying, tipping, rating, receipts and payouts.
import { z } from "zod";

import { defineAction } from "../action.ts";
import { paymentStatus, ratingMeasure } from "../choices.ts";
import { cents, id, moment, words } from "../fields.ts";

const oneQuest = z.object({ questId: id });
const paymentNow = oneQuest.extend({ status: paymentStatus });

/** Captures the hold and pays the worker. Sending it twice charges once. */
export const confirmAndPay = defineAction({
  input: oneQuest,
  output: paymentNow,
  failures: ["dispute_open", "already_settled", "proof_not_sent", "hold_missing", "charge_failed"],
});

/** One tip per quest. It is its own charge, and it has no fee. */
export const tipWorker = defineAction({
  input: oneQuest.extend({ tipCents: cents.min(1) }),
  output: oneQuest.extend({ tipCents: cents }),
  failures: ["job_not_done", "job_refunded", "already_tipped", "charge_failed"],
});

/**
 * Places a new card hold when the old one failed or ran out. No money moves. The answer is
 * "account_paused" only when the new hold would book someone. A job that is already booked gets its
 * hold, so its worker is paid.
 */
export const renewHold = defineAction({
  input: oneQuest,
  output: paymentNow,
  failures: ["account_paused", "hold_not_needed", "hold_failed"],
});

const ratedMeasures = {
  worker: ["quality_of_work", "on_time", "communication", "professionalism", "friendliness"],
  poster: ["clear_instructions", "pays_promptly", "accurate_posting", "respectful", "friendliness"],
} as const satisfies Record<string, readonly z.output<typeof ratingMeasure>[]>;

const stars = z.int().min(1).max(5);

function scoresFor<Measure extends string>(measures: readonly Measure[]) {
  return z.record(z.enum(measures), stars);
}

/** Hidden until both people have rated. */
export const ratePerson = defineAction({
  input: oneQuest.extend({
    rating: z.discriminatedUnion("about", [
      z.object({ about: z.literal("worker"), scores: scoresFor(ratedMeasures.worker) }),
      z.object({ about: z.literal("poster"), scores: scoresFor(ratedMeasures.poster) }),
    ]),
    words: words(1000).nullable(),
  }),
  output: z.object({ ratingId: id, shown: z.boolean() }),
  failures: ["job_not_done", "already_rated"],
});

/** Opens the payment provider's own page, where the worker gives their bank details. */
export const setUpPayouts = defineAction({
  input: z.object({}),
  output: z.object({ setupUrl: z.url({ protocol: /^https$/ }) }),
  failures: ["id_not_verified", "provider_unavailable"],
});

export const setPayoutSpeed = defineAction({
  input: z.object({ speed: z.enum(["standard", "instant"]) }),
  output: z.object({ speed: z.enum(["standard", "instant"]) }),
  failures: ["payouts_not_set_up", "instant_not_available"],
});

const cursor = z.string().min(1).max(200);

/** What the poster paid, newest first. The fee comes out of the labor, not on top of it. */
export const listReceipts = defineAction({
  input: z.object({ cursor: cursor.nullable() }),
  output: z.object({
    receipts: z.array(
      oneQuest.extend({
        paymentId: id,
        title: z.string(),
        paidAt: moment,
        laborCents: cents,
        materialsCents: cents,
        tipCents: cents,
        feeCents: cents,
      }),
    ),
    nextCursor: cursor.nullable(),
  }),
  failures: [],
});

/** The address is saved for next time. */
export const emailReceipt = defineAction({
  input: z.object({ paymentId: id, email: z.email().max(254) }),
  output: z.object({ paymentId: id }),
  failures: ["email_not_sent"],
});
