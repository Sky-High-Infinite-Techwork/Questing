// The one check on words and photos that other people will see.
import { describeSafely } from "../actions/describe-safely.ts";
import { type Answer, fine, type From, type Refused, waiting } from "./answers.ts";
import { look } from "./look.ts";
import { checkPhotos, stopPhotos } from "./photos.ts";
import { type ContentCheckSetup, type Deadline, startDeadline } from "./service.ts";
import { type Box, checkWords, letHelpThrough, markBoxes } from "./words.ts";

interface Sent<FileIds extends readonly string[]> extends From {
  /** Every box the person typed in, also the ones that didn't change, so they are read together. */
  readonly words: readonly Box[];
  /** Each must have passed checkArrived. */
  readonly fileIds: FileIds;
  /** The person is still typing and nothing goes up yet. Only checkPhoto sets it. */
  readonly isDraft?: boolean;
}

/**
 * Call it in an action's `before` step, after the action's own checks, and return its failure when it
 * isn't "fine". Never call it inside a transaction, because an outside service must not hold a lock.
 * With no photos it can only refuse the words.
 */
export function checkContent(
  setup: ContentCheckSetup,
  sent: Sent<readonly []>,
): Promise<Answer<"words_not_allowed">>;
export function checkContent(
  setup: ContentCheckSetup,
  sent: Sent<readonly string[]>,
): Promise<Answer<Refused>>;
export async function checkContent(
  setup: ContentCheckSetup,
  { words, isDraft = false, ...sent }: Sent<readonly string[]>,
): Promise<Answer<Refused>> {
  const boxes = words
    .map(({ field, text }) => ({ field, text: text.trim() }))
    .filter(({ text }) => text !== "");
  const typed = { ...sent, boxes, isDraft };
  const deadline = startDeadline(setup);
  let answer: Answer<Refused>;
  try {
    answer = await decide(setup, typed, deadline);
  } catch (error) {
    console.error(`The check on words and photos can't answer: ${describeSafely(error)}`);
    answer = waiting("not_checked_yet");
  } finally {
    deadline.end();
  }
  const mayGoAnyway = answer.answer === "waiting" && sent.fileIds.length === 0;
  return mayGoAnyway && (await letHelpThrough(setup, typed)) ? fine : answer;
}

/** Throws when it can't be sure. */
async function decide(
  setup: ContentCheckSetup,
  { accountId, place, boxes, isDraft, fileIds }: Typed,
  deadline: Deadline,
): Promise<Answer<Refused>> {
  const from = { accountId, place };
  const ids = [...new Set(fileIds)];
  const marked = markBoxes(setup, boxes);
  const wordMarks = marked.map(({ mark }) => mark);
  const before = await deadline.within(look(setup, accountId, { fileIds: ids, wordMarks }));
  if (before.refusal) return before.refusal;
  // A photo that passed is never sent again.
  if (boxes.length === 0 && before.unchecked.length === 0) return fine;

  // The words come first, and photos with refused words are never looked at.
  const { answer, isUrgent } = await deadline.within(
    checkWords(setup, { ...from, boxes: marked, isDraft }, before, deadline),
  );
  if (isUrgent) await deadline.within(stopPhotos(setup, from, before.photos, deadline));
  if (answer.answer !== "fine" || ids.length === 0) return answer;

  const photos = await checkPhotos(setup, from, before.unchecked, deadline);
  if (photos.answer !== "fine") return photos;
  // Any photo can be held or refused while the words or another photo were looked at, also one that
  // passed long ago. So all of them are read once more, together, before this says fine.
  const after = await deadline.within(look(setup, accountId, { fileIds: ids }));
  if (after.refusal) return after.refusal;
  if (after.unchecked.length > 0) throw new Error("The answer on a photo is gone");
  return fine;
}

interface Typed extends From {
  readonly boxes: readonly Box[];
  readonly isDraft: boolean;
  readonly fileIds: readonly string[];
}
