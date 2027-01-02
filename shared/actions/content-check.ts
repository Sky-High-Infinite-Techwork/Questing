// The contracts for the check on words and photos: saying yes to it, checking a photo early, asking
// for another look, and the admin's list.
import { z } from "zod";

import { defineAction } from "../action.ts";
import { contentAnswer, contentPlace, contentReason } from "../choices.ts";
import { cursor, id, moment, words } from "../fields.ts";

/** One box a person types in, like a post's title. */
const typedBox = z.object({ field: words(40), text: z.string().trim().max(2000) });
/** The longest post is a title, a description and 50 tools. */
const typedBoxes = z.array(typedBox).max(60);

/**
 * Saves the person's answer about an outside service checking what they send. The newest one counts.
 * Nothing they type and no photo goes to that service without a yes to the newest words.
 */
export const agreeToCheck = defineAction({
  input: z.object({
    /** Which version of the words they said yes to. Null is a no, or takes a yes back. */
    version: z.int32().min(1).nullable(),
  }),
  output: z.object({ agreed: z.boolean() }),
  /** The words have changed since this phone showed them, so the yes doesn't count. */
  failures: ["words_changed"],
});

/**
 * Checks a photo as soon as it has arrived, so the person learns about a bad one while picking it.
 * The words typed so far are checked first, and a photo with refused words is not looked at.
 */
export const checkPhoto = defineAction({
  input: z.object({ fileId: id, place: contentPlace, words: typedBoxes }),
  output: z.object({ fileId: id }),
  failures: ["photo_not_allowed", "words_not_allowed", "file_missing"],
});

/** Asks an admin to look at something the check refused. The server finds its own saved no. */
export const askForAnotherLook = defineAction({
  input: z.object({
    place: contentPlace,
    refused: z.union([
      z.object({ words: typedBoxes.min(1) }).strict(),
      z.object({ fileId: id }).strict(),
    ]),
    /** What the person adds, if anything. */
    line: words(500).nullable(),
  }),
  output: z.object({ askedAt: moment }),
  failures: ["nothing_refused", "already_asked"],
});

/** One thing for an admin to look at. Exactly one of words and fileId is set. */
const contentLook = z.object({
  lookId: id,
  personId: id,
  place: contentPlace,
  words: z.array(z.object({ field: z.string(), text: z.string() })).nullable(),
  fileId: id.nullable(),
  answer: contentAnswer,
  /** Null when it is a call for help, which breaks no rule. */
  reason: contentReason.nullable(),
  /** When it joined the list, for how long it has waited. */
  waitingSince: moment,
  /** Set when the person asked for another look. */
  asked: z.object({ line: z.string().nullable() }).nullable(),
  isUrgent: z.boolean(),
  isCallForHelp: z.boolean(),
  isHeld: z.boolean(),
});

/**
 * Admins only. Urgent ones first, then calls for help, then proof and fix photos, then the oldest. A
 * page at a time until nextCursor is null.
 */
export const readContentLooks = defineAction({
  input: z.object({ cursor: cursor.nullable() }),
  output: z.object({ looks: z.array(contentLook), nextCursor: cursor.nullable() }),
  failures: [],
});

/** Admins only. A hold stops every timed delete, and only admins can open the item from then on. */
export const decideContentLook = defineAction({
  input: z.object({
    lookId: id,
    choice: z.enum(["let_it_go_up", "keep_it_off", "hold_for_legal_report"]),
  }),
  output: z.object({ lookId: id }),
  failures: ["already_decided", "is_yourself"],
});
