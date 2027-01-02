// The check on everything a person typed in one go.
import { inTransaction } from "../actions/repeat/request.ts";
import { type Answer, fine, type From, refused, waiting } from "./answers.ts";
import { withPlaces } from "./hourly-limit.ts";
import { type Look, look } from "./look.ts";
import { markWords } from "./marks.ts";
import { readOwnList } from "./own-list.ts";
import { judgeWords, rulesVersion, staysBack, type Verdict } from "./rules.ts";
import { askService, type ContentCheckSetup, type Deadline, logAnswer } from "./service.ts";

export interface Box {
  readonly field: string;
  readonly text: string;
}

interface WordsSent extends From {
  /** Without the empty ones. */
  readonly boxes: readonly Box[];
  /** Nothing of it goes up yet, so it isn't put on the admin list. */
  readonly isDraft: boolean;
}

interface MarkedBox extends Box {
  readonly mark: string;
}

const textOf = (boxes: readonly Box[]) => boxes.map(({ text }) => text).join("\n");

/** Throws without the key, because then nobody could find the same words again. */
export function markBoxes(
  { wordKey }: ContentCheckSetup,
  boxes: readonly Box[],
): readonly MarkedBox[] {
  if (boxes.length === 0) return [];
  if (!wordKey) throw new Error("Set QUESTING_CONTENT_KEY before checking words");
  return boxes.map((box) => ({ ...box, mark: markWords(box.text, wordKey) }));
}

/**
 * Throws when it can't be sure. `now` was looked up with the marks of these boxes just before.
 * `isUrgent` is for the photos that came with the words.
 */
export async function checkWords(
  setup: ContentCheckSetup,
  { boxes, ...sent }: Omit<WordsSent, "boxes"> & { readonly boxes: readonly MarkedBox[] },
  now: Look,
  deadline: Deadline,
): Promise<{ readonly answer: Answer<"words_not_allowed">; readonly isUrgent: boolean }> {
  const { accountId } = sent;
  const rows = now.sameWords;
  const calm = (answer: Answer<"words_not_allowed">) => ({ answer, isUrgent: false });
  // An admin's yes is for each box by itself, so the others are still read.
  const allowed = new Set(
    rows.flatMap(({ letUp, heldAt, wordMarks }) => (letUp && !heldAt ? wordMarks : [])),
  );
  const left = boxes.filter(({ mark }) => !allowed.has(mark));
  if (left.length === 0) return calm(fine);

  const marks = new Set(left.map(({ mark }) => mark));
  const same = rows.filter(
    ({ wordMarks }) =>
      new Set(wordMarks).size === marks.size && wordMarks.every((mark) => marks.has(mark)),
  );
  // A no counts for as long as its row is there.
  const saved = same.find(
    ({ answer, letUp, heldAt }) => answer === "no" || letUp === false || heldAt,
  );
  if (saved) {
    return { answer: refused("words_not_allowed", saved.reason), isUrgent: saved.urgent };
  }

  const text = textOf(left);
  const list = readOwnList(text);
  let verdict = list;
  if (list.answer === "no") {
    logAnswer("words", list, "by our own list");
  } else {
    if (!now.isAgreed) return calm(waiting("check_not_agreed"));
    const service = await withPlaces(
      setup,
      { accountId, count: 1, deadline },
      async (takePlace) => {
        const place = await takePlace();
        if (!place) return "not_checked_yet";
        // They may have taken their yes back while the place was taken.
        const { isAgreed } = await look(setup, accountId, { fileIds: [] });
        if (!isAgreed) return "check_not_agreed";
        return askService(setup, { place, what: "words", deadline }, async () =>
          judgeWords(await setup.moderation.scoreWords(text), list.callForHelp),
        );
      },
    );
    if (typeof service === "string") return calm(waiting(service));
    // The service's fine doesn't undo what the list wasn't sure of.
    verdict = service.answer === "fine" ? list : service;
  }
  if (verdict.answer === "fine") return calm(fine);
  const isListed = same.some(({ answer }) => answer === "not_sure");
  const isRefused = staysBack("words", verdict);
  if (isRefused || !(sent.isDraft || isListed)) {
    await saveWords(setup, { ...sent, boxes: left }, verdict, deadline);
  }
  return isRefused
    ? { answer: refused("words_not_allowed", verdict.reason), isUrgent: verdict.isUrgent }
    : calm(fine);
}

/**
 * Someone who is hurt or in danger isn't kept waiting. Their chat message goes up after our own list
 * alone when the service can't answer or they haven't said yes to it. False when it isn't that.
 */
export async function letHelpThrough(setup: ContentCheckSetup, sent: WordsSent): Promise<boolean> {
  const list = readOwnList(textOf(sent.boxes));
  if (sent.place !== "message" || !list.callForHelp || list.answer === "no") return false;
  // Their message goes up now whatever the time, so this is saved whatever the time.
  if (!sent.isDraft) await saveWords(setup, sent, list, { mustBeOpen: () => undefined });
  return true;
}

/** An answer that is late by the time it is saved is undone, because the person was told to wait. */
async function saveWords(
  { db, clock, wordKey }: ContentCheckSetup,
  { accountId, place, boxes }: Omit<WordsSent, "isDraft">,
  { answer, reason, isUrgent, callForHelp }: Verdict,
  deadline: Pick<Deadline, "mustBeOpen">,
): Promise<void> {
  const now = clock();
  deadline.mustBeOpen();
  await inTransaction(db, async (tx) => {
    await tx.contentCheck.create({
      data: {
        accountId,
        place,
        words: boxes.map(({ field, text }) => ({ field, text })),
        wordMarks: wordKey ? boxes.map(({ text }) => markWords(text, wordKey)) : [],
        answer,
        reason,
        urgent: isUrgent,
        callForHelp,
        rulesVersion,
        createdAt: now,
        answeredAt: now,
      },
    });
    deadline.mustBeOpen();
  });
}
