// The contracts for reports, disputes and appeals, and what an admin does with them.
import { z } from "zod";

import { defineAction } from "../action.ts";
import { disputeStatus, reportReason, strikeChoice } from "../choices.ts";
import { cents, id, words } from "../fields.ts";

const oneDispute = z.object({ disputeId: id });
const disputeNow = oneDispute.extend({ status: disputeStatus });

/** What the person hopes for. The admin still decides. */
export const reportWish = z.enum([
  "fix_the_work",
  "part_of_the_pay_back",
  "all_of_the_pay_back",
  "pay_for_work_done",
  "pay_for_time",
  "cover_materials",
  "just_tell_the_team",
]);

/**
 * A report about the work, a no-show or the pay opens a dispute, unless it is only to tell the team.
 * Those reports need a checked ID, and so does one about a person. Reporting a quest you can see for
 * any other reason does not.
 */
export const reportProblem = defineAction({
  input: z
    .object({
      questId: id.nullable(),
      personId: id.nullable(),
      reason: reportReason,
      whatHappened: words(2000),
      photoFileId: id.nullable(),
      wish: reportWish.nullable(),
    })
    .refine((report) => report.questId !== null || report.personId !== null, {
      path: ["questId"],
      error: "Say which quest or person this is about.",
    }),
  output: z.object({ reportId: id, disputeId: id.nullable() }),
  failures: ["id_not_verified", "file_missing"],
});

export const addEvidence = defineAction({
  input: oneDispute
    .extend({ note: words(2000).nullable(), fileId: id.nullable() })
    .refine((evidence) => evidence.note !== null || evidence.fileId !== null, {
      path: ["note"],
      error: "Add a note or a photo.",
    }),
  output: z.object({ evidenceId: id }),
  failures: ["dispute_closed", "file_missing"],
});

/** Each dispute can be appealed once, and a different admin reviews it. */
export const appealDecision = defineAction({
  input: oneDispute.extend({ reason: words(2000), photoFileId: id.nullable() }),
  output: disputeNow,
  failures: ["not_decided", "already_appealed", "file_missing"],
});

/** Admins only. The decision also settles the pay, and it is safe to send twice. */
export const decideDispute = defineAction({
  input: oneDispute.extend({
    decision: z.discriminatedUnion("outcome", [
      z.object({ outcome: z.literal("pay_worker") }),
      z.object({ outcome: z.literal("split"), workerCents: cents }),
      z.object({ outcome: z.literal("refund_poster") }),
      z.object({ outcome: z.literal("close_case") }),
    ]),
    strike: strikeChoice,
    /** Needed even when nobody gets a strike. */
    strikeReason: words(1000),
    decisionReason: words(2000),
  }),
  output: disputeNow,
  failures: [
    "already_decided",
    "own_appeal",
    "outcome_not_possible",
    "split_too_big",
    "hold_failed",
  ],
});

/** Admins only. */
export const askForEvidence = defineAction({
  input: oneDispute.extend({ from: z.enum(["worker", "poster", "both"]) }),
  output: oneDispute,
  failures: ["dispute_closed"],
});
