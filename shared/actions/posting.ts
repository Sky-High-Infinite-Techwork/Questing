// The contracts for posting a quest, editing it, adding work to a live one, and loading quests.
import { z } from "zod";

import { defineAction } from "../action.ts";
import {
  audience as audienceKind,
  endedBecause,
  extraWorkStatus,
  hiringMode,
  materialsPlan,
  payUnit,
  questKind,
  questStatus,
  repeatRule,
  toolSource,
} from "../choices.ts";
import { cents, cursor, id, jobPlace, moment, roughPosition, words } from "../fields.ts";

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
  /**
   * The job is inside a home or cares for a person, so the worker needs a background check.
   * An app from before this field sends nothing, which means no.
   */
  needsCheck: z.boolean().default(false),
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
  input: z.object({
    postKey: id,
    quest: questDetails,
    /** Extra work the worker denied, when this post turns it into its own quest. */
    fromExtraWorkId: id.nullable().default(null),
  }),
  output: z.object({ questId: id, status: questStatus }),
  failures: [
    "id_not_verified",
    "account_paused",
    "outside_area",
    "starts_in_past",
    "worker_unavailable",
    "extra_work_not_open",
    "words_not_allowed",
  ],
});

/** Sends the whole quest as it should now read, so the same rules check a post and an edit. */
export const editQuest = defineAction({
  input: z.object({ questId: id, quest: questDetails }),
  output: z.object({ questId: id }),
  failures: [
    "already_hired",
    "quest_closed",
    "kind_cannot_change",
    /** A first come quest can't start taking applications, with or without offers. */
    "first_come_stays",
    /** Someone has offered, so the terms an offer does not record are fixed. */
    "offers_waiting",
    "outside_area",
    "starts_in_past",
    "worker_unavailable",
    "words_not_allowed",
  ],
});

/** The worker then accepts it, or denies it and it can become its own quest. */
export const addExtraWork = defineAction({
  input: z.object({ questId: id, description: words(1000), addedPayCents: cents }),
  output: z.object({ extraWorkId: id }),
  failures: ["job_not_live", "extra_work_waiting", "words_not_allowed"],
});

const pay = z.object({ cents, unit: payUnit });
const firstName = z.string();
const count = z.int().min(0);

/** One of the poster's own quests, as a card in their list. */
export const postCard = z.object({
  questId: id,
  kind: questKind,
  status: questStatus,
  title: z.string(),
  jobType: z.string(),
  /** The posted pay. Null on a help request. */
  pay: pay.nullable(),
  startsAt: moment,
  endsAt: moment,
  town: z.string(),
  hiringMode,
  repeats: repeatRule.nullable(),
  audience: audienceKind,
  /** When everyone nearby can see it, for favorites first. Null for any other audience. */
  publicAt: moment.nullable(),
  /** The one favorite picked, or the primary regular. */
  pickedFirstName: firstName.nullable(),
  waitingOffers: count,
  hiredFirstName: firstName.nullable(),
  /** What was agreed at the hire. Null before it, and on a help request. */
  hiredPay: pay.nullable(),
  /** Set when nobody was booked and it ended by itself. An older server leaves it out. */
  endedBecause: endedBecause.nullish(),
});
export type PostCard = z.output<typeof postCard>;

/** The poster's own quests, newest first, a page at a time until nextCursor is null. */
export const listMyPosts = defineAction({
  input: z.object({
    /** Finished means done or canceled. Every other status is active. */
    show: z.enum(["active", "finished"]),
    /** From the page before. Null for the first page. */
    cursor: cursor.nullable(),
  }),
  output: z.object({ posts: z.array(postCard), nextCursor: cursor.nullable() }),
  failures: [],
});

/** One of the poster's own quests, with everything needed to edit it. */
export const loadMyPost = defineAction({
  input: z.object({ questId: id }),
  output: z.object({
    questId: id,
    status: questStatus,
    /** The same shape an edit sends. */
    quest: questDetails,
    /** The people named in the quest's audience, in the same order. */
    picked: z.array(z.object({ workerId: id, firstName })),
    waitingOffers: count,
    hired: z.object({ workerId: id, firstName }).nullable(),
    /** What was agreed at the hire. It can differ from the posted pay after a counter-offer. */
    hiredPay: pay.nullable(),
    /** Newest first. */
    extraWork: z.array(
      z.object({
        extraWorkId: id,
        description: z.string(),
        addedPayCents: cents,
        status: extraWorkStatus,
      }),
    ),
    /** Set when nobody was booked and it ended by itself. An older server leaves it out. */
    endedBecause: endedBecause.nullish(),
    /**
     * The money held for a paid quest that ended. It is on its way back, or nothing is held.
     * Null on a help request and before the end. An older server leaves it out.
     */
    cardBack: z.enum(["on_its_way", "done"]).nullish(),
  }),
  failures: [],
});

/** One quest, for anyone who may see it. A quest they may not see looks like one that is gone. */
export const loadQuest = defineAction({
  input: z.object({ questId: id }),
  output: questFields.omit({ place: true, audience: true }).extend({
    questId: id,
    status: questStatus,
    kind: questKind,
    /** Null on a help request. */
    pay: pay.nullable(),
    town: z.string(),
    roughSpot: roughPosition,
    /** Only for the poster, and for the hired worker until the job is done or canceled. */
    exactPlace: jobPlace.nullable(),
    posterId: id,
    posterFirstName: firstName,
    posterIdVerified: z.boolean(),
  }),
  failures: [],
});
