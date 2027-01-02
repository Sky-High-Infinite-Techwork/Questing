// What a score means. Words and photos each have two lines for every kind of problem: from the top one
// up is a no, from the lower one up is not sure, and below both is fine.
import type { ContentAnswer, ContentReason } from "@questing/shared/choices";

import type { PhotoKind, Scores, WordKind } from "../services/slots.ts";

/** Saved with each answer. Count it up with every change to this file's rules. */
export const rulesVersion = 1;

/** What happens when the answer is "not sure". Skyy's choice: words go up, and photos stay back. */
export const whenNotSure = { words: "goes_up", photo: "stays_back" } as const;

interface Lines {
  /** Null for a call for help, which breaks no rule and is never refused. */
  readonly reason: ContentReason | null;
  readonly no: number;
  readonly notSure: number;
}

// The numbers are careful first guesses. They get measured when the real service is added. When more
// than one kind is over the same line, the first one here is the reason.
const wordLines: Readonly<Record<WordKind, Lines>> = {
  sexual_minors: { reason: "sexual", no: 0.3, notSure: 0.1 },
  sexual: { reason: "sexual", no: 0.8, notSure: 0.4 },
  threat: { reason: "harassing_or_hateful", no: 0.7, notSure: 0.3 },
  hate: { reason: "harassing_or_hateful", no: 0.7, notSure: 0.3 },
  harassment: { reason: "harassing_or_hateful", no: 0.8, notSure: 0.4 },
  illegal: { reason: "illegal_or_unsafe", no: 0.8, notSure: 0.4 },
  violence: { reason: "illegal_or_unsafe", no: 0.8, notSure: 0.4 },
  self_harm: { reason: null, no: Infinity, notSure: 0.3 },
};

const photoLines: Readonly<Record<PhotoKind, Lines>> = {
  sexual: { reason: "photo_not_allowed", no: 0.7, notSure: 0.3 },
  violence: { reason: "photo_not_allowed", no: 0.8, notSure: 0.4 },
  self_harm: { reason: "photo_not_allowed", no: 0.7, notSure: 0.3 },
};

export interface Verdict {
  readonly answer: ContentAnswer;
  readonly reason: ContentReason | null;
}

export const judgeWords = (scores: Scores<WordKind>) => judge(wordLines, scores);
export const judgePhoto = (scores: Scores<PhotoKind>) => judge(photoLines, scores);

/** Throws for a score that is missing or odd, because then the service didn't really answer. */
function judge(
  lines: Readonly<Record<string, Lines>>,
  scores: Readonly<Record<string, unknown>>,
): Verdict {
  const scored = Object.entries(lines).map(([kind, line]) => {
    const score = scores[kind];
    if (typeof score !== "number" || !(score >= 0 && score <= 1))
      throw new Error("A score is missing");
    return { ...line, score };
  });
  const no = scored.find(({ score, no }) => score >= no);
  if (no) return { answer: "no", reason: no.reason };
  const notSure = scored.find(({ score, notSure }) => score >= notSure);
  return notSure
    ? { answer: "not_sure", reason: notSure.reason }
    : { answer: "fine", reason: null };
}
