// The contracts for offers, hiring, and first-come claims.
import { z } from "zod";

import { defineAction } from "../action.ts";
import { offerStatus, questStatus } from "../choices.ts";
import { cents, id, moment, position, reading, words } from "../fields.ts";

const oneQuest = z.object({ questId: id });
const oneOffer = z.object({ offerId: id });
const questNow = oneQuest.extend({ status: questStatus });
const newOffer = oneQuest.extend({ note: words(500).nullable() });

/** What can stop a worker from taking a quest. All but the last open their own screens. */
const cannotTake = [
  "id_not_verified",
  "account_paused",
  "background_check_needed",
  "quest_closed",
] as const;

export const applyToQuest = defineAction({
  input: newOffer,
  output: oneOffer,
  failures: [...cannotTake, "already_applied"],
});

export const offerToHelp = defineAction({
  input: newOffer,
  output: oneOffer,
  failures: [...cannotTake, "already_applied"],
});

export const counterOffer = defineAction({
  input: oneQuest.extend({
    /** Whose offer this is. Either that worker or the poster may counter. */
    workerId: id,
    amountCents: cents.min(1),
    reason: words(300).nullable(),
  }),
  output: oneOffer,
  failures: [...cannotTake, "counters_off"],
});

/** Hires the worker at the offer's price. On a paid job this places the card hold first. */
export const hire = defineAction({
  input: oneOffer.extend({
    /** The price the poster saw. A hire is refused if it changed since. Null on a help request. */
    amountCents: cents.min(1).nullable(),
  }),
  output: questNow,
  failures: ["account_paused", "offer_gone", "price_changed", "already_booked", "hold_failed"],
});

export const declineOffer = defineAction({
  input: oneOffer,
  output: oneOffer,
  failures: ["already_hired"],
});

export const withdrawOffer = defineAction({
  input: oneQuest,
  output: oneOffer,
  failures: ["already_hired", "quest_closed"],
});

export const offerSort = z.enum(["top_rated", "closest", "lowest_price"]);

/** The poster's list of waiting offers. */
export const listOffers = defineAction({
  input: oneQuest.extend({ sort: offerSort.default("top_rated") }),
  output: z.object({
    offers: z.array(
      z.object({
        offerId: id,
        workerId: id,
        workerFirstName: z.string(),
        /** Null while the worker is new. */
        score: z.number().min(1).max(5).nullable(),
        idVerified: z.boolean(),
        amountCents: cents.nullable(),
        isCounter: z.boolean(),
        note: z.string().nullable(),
        status: offerStatus,
        /** Short facts to show. They never change the order. */
        facts: z.array(z.enum(["closest", "worked_together"])),
      }),
    ),
  }),
  failures: [],
});

/**
 * Tells others someone is on the way. It does not claim the quest. It is for first-come quests, where
 * nobody is booked yet, so a pause always refuses it and never stops someone who is booked.
 */
export const markOnMyWay = defineAction({
  input: oneQuest.extend({ from: position }),
  output: oneQuest.extend({ arrivesAt: moment }),
  failures: ["id_not_verified", "account_paused", "quest_closed"],
});

/**
 * Checks the worker is there and starts the job. On a first-come quest this is the claim, and only
 * then can the answer be "account_paused". A paused worker still starts a job they were booked for.
 */
export const startQuest = defineAction({
  input: oneQuest.extend({
    /** Proves nothing by itself, because it doesn't say how exact or how old it is. */
    at: position,
    /** What the on-site check uses. Without it the answer is "location_unclear". */
    reading: reading.optional(),
  }),
  output: questNow,
  failures: [
    ...cannotTake,
    "not_hired",
    "not_on_site",
    /** There is no reading, or it is too rough or too old. The person can try again. */
    "location_unclear",
    "claiming_off",
    "out_of_range",
    "already_claimed",
    "hold_failed",
  ],
});

export const releaseClaim = defineAction({
  input: oneQuest,
  output: questNow,
  failures: ["not_your_claim"],
});
