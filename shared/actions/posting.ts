// The contracts for posting a quest, editing it, and adding work to a live one.
import { z } from "zod";

import { defineAction } from "../action.ts";
import { materialsPlan, payUnit, questStatus, repeatRule, toolSource } from "../choices.ts";
import { cents, id, jobPlace, moment, words } from "../fields.ts";

const wholeNumber = z.int32().min(1);

const hiring = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("apply"), counterOffersAllowed: z.boolean() }),
  z.object({
    mode: z.literal("first_come"),
    /** How close, in travel time, a worker must be to claim. Null when claiming is off. */
    claimRangeMinutes: wholeNumber.nullable(),
  }),
]);

const audience = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("everyone") }),
  z.object({
    kind: z.literal("favorites_first"),
    headStartHours: wholeNumber,
    /** Set to give one worker the first look. Null means every favorite. */
    workerId: id.nullable(),
  }),
  z.object({
    kind: z.literal("regulars"),
    /** The primary first, then the backups in order. */
    workerIds: z.array(id).min(1).max(20),
    responseHours: wholeNumber,
  }),
]);

const questFields = z.object({
  title: words(80),
  description: z.string().trim().max(2000),
  jobType: words(60),
  startsAt: moment,
  endsAt: moment,
  place: jobPlace,
  hiring,
  audience,
  /** Null for a one-time job. */
  repeats: repeatRule.nullable(),
  proof: z.object({ photos: z.boolean(), video: z.boolean(), note: z.boolean() }),
  idVerifiedOnly: z.boolean(),
  materials: materialsPlan,
  workerMaterialsAllowed: z.boolean(),
  tools: z.array(z.object({ name: words(60), source: toolSource })).max(50),
  dontShowcase: z.boolean(),
});

function hasRepeats(values: string[]): boolean {
  return new Set(values.map((value) => value.toLowerCase())).size < values.length;
}

/** Everything the poster decides about a quest. The server decides the rest. */
export const questDetails = z
  .discriminatedUnion("kind", [
    questFields.extend({ kind: z.literal("paid"), payCents: cents.min(1), payUnit }),
    questFields.extend({ kind: z.literal("help") }),
  ])
  .superRefine((quest, context) => {
    const reject = (path: string[], message: string) => {
      context.addIssue({ code: "custom", path, message });
    };
    if (Date.parse(quest.endsAt) <= Date.parse(quest.startsAt)) {
      reject(["endsAt"], "The end must be after the start.");
    }
    if (
      quest.kind === "help" &&
      quest.hiring.mode === "apply" &&
      quest.hiring.counterOffersAllowed
    ) {
      reject(["hiring", "counterOffersAllowed"], "A help request has no price to counter.");
    }
    if (quest.audience.kind === "regulars") {
      if (quest.repeats === null) reject(["repeats"], "A regular needs a repeating job.");
      if (hasRepeats(quest.audience.workerIds)) {
        reject(["audience", "workerIds"], "Each regular can be listed once.");
      }
    }
    if (hasRepeats(quest.tools.map((tool) => tool.name))) {
      reject(["tools"], "Each tool can be listed once.");
    }
  });
export type QuestDetails = z.output<typeof questDetails>;

export const postQuest = defineAction({
  /** The app makes one postKey per post, so sending it twice posts once. */
  input: z.object({ postKey: id, quest: questDetails }),
  output: z.object({ questId: id, status: questStatus }),
  failures: ["id_not_verified", "outside_area", "starts_in_past"],
});

/** Sends the whole quest as it should now read, so the same rules check a post and an edit. */
export const editQuest = defineAction({
  input: z.object({ questId: id, quest: questDetails }),
  output: z.object({ questId: id }),
  failures: ["already_hired", "kind_cannot_change", "outside_area", "starts_in_past"],
});

/** The worker then accepts it, or denies it and it can become its own quest. */
export const addExtraWork = defineAction({
  input: z.object({ questId: id, description: words(1000), addedPayCents: cents }),
  output: z.object({ extraWorkId: id }),
  failures: ["job_not_live"],
});
