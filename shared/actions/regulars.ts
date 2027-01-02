// The contracts for hiring someone again, regulars and their visits, and favorites.
import { z } from "zod";

import { defineAction } from "../action.ts";
import { visitAnswer } from "../choices.ts";
import { id, words } from "../fields.ts";
import { postQuest, questDetails } from "./posting.ts";

const oneRegular = z.object({ regularId: id });
const visitDate = z.iso.date();
const passNote = words(160).nullable();

/** Posts a new quest aimed at the worker who did a finished one. */
export const hireAgain = defineAction({
  input: z.object({
    finishedQuestId: id,
    /** Works like the one in postQuest, so sending it twice posts once. */
    postKey: id,
    quest: questDetails,
  }),
  output: postQuest.output,
  failures: [
    "id_not_verified",
    "account_paused",
    "outside_area",
    "starts_in_past",
    "worker_unavailable",
    "job_not_done",
    "worker_gone",
    "words_not_allowed",
  ],
});

/** Adds a worker to a repeating quest, behind any regulars it already has. */
export const makeRegular = defineAction({
  input: z.object({ questId: id, workerId: id }),
  output: oneRegular,
  failures: ["account_paused", "not_repeating", "already_regular", "worker_gone"],
});

/** Only a yes books the worker, so only a yes can get "account_paused". */
export const answerVisit = defineAction({
  input: z.object({
    visitId: id,
    answer: z.discriminatedUnion("choice", [
      z.object({ choice: z.literal("yes") }),
      z.object({ choice: z.literal("pass"), note: passNote }),
      z.object({ choice: z.literal("undo") }),
    ]),
  }),
  output: z.object({ visitId: id, answer: visitAnswer }),
  failures: ["account_paused", "visit_filled", "visit_started"],
});

/** The worker marks a coming date they cannot make, or takes that back. */
export const blockVisitDate = defineAction({
  input: oneRegular.extend({
    date: visitDate,
    change: z.discriminatedUnion("choice", [
      z.object({ choice: z.literal("block"), note: passNote }),
      z.object({ choice: z.literal("undo") }),
    ]),
  }),
  output: oneRegular.extend({ date: visitDate, blocked: z.boolean() }),
  failures: ["visit_filled", "visit_started"],
});

/** The poster skips one coming visit. */
export const skipVisit = defineAction({
  input: oneRegular.extend({ date: visitDate }),
  output: oneRegular.extend({ date: visitDate }),
  failures: ["visit_started"],
});

export const endRegular = defineAction({
  input: oneRegular,
  output: oneRegular,
  failures: ["visit_started"],
});

export const setFavorite = defineAction({
  input: z.object({ personId: id, favorite: z.boolean() }),
  output: z.object({ personId: id, favorite: z.boolean() }),
  failures: ["id_not_verified", "is_yourself"],
});
