// What a score means. Words and photos each have two lines for every kind of problem: from the top one
// up is a no, from the lower one up is not sure, and below both is fine.
import type { ContentAnswer, ContentReason } from "@questing/shared/choices";

import type { PhotoKind, Scores, WordKind } from "../services/slots.ts";

/** Saved with each answer. Count it up with every change to these rules or to own-list.ts. */
export const rulesVersion = 3;

/**
 * What happens when the answer is "not sure". Skyy's choice: words go up, and photos stay back. To let
 * photos up too, also change what takeFile in files.ts accepts.
 */
const whenNotSure: Readonly<Record<"words" | "photo", "goes_up" | "stays_back">> = {
  words: "goes_up",
  photo: "stays_back",
};

export function staysBack(what: "words" | "photo", { answer, callForHelp }: Verdict): boolean {
  if (answer !== "not_sure") return answer === "no";
  return whenNotSure[what] === "stays_back" && !callForHelp;
}

interface Lines {
  /** Null for a call for help, which breaks no rule and is never refused. */
  readonly reason: ContentReason | null;
  readonly no: number;
  readonly notSure: number;
  readonly isUrgent?: true;
}

// The numbers are careful first guesses. They get measured when the real service is added. When more
// than one kind is over the same line, the first one here is the reason.
const wordLines: Readonly<Record<WordKind, Lines>> = {
  sexual_minors: { reason: "sexual", no: 0.3, notSure: 0.1, isUrgent: true },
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
  /** About a child and sex. It never goes out again, and admins are told at once. */
  readonly isUrgent: boolean;
  /** Someone may be hurt or in danger. It is first on the admin list. */
  readonly callForHelp: boolean;
}

/** `heardHelp` is whether our own list already found a call for help in these words. */
export const judgeWords = (scores: Scores<WordKind>, heardHelp: boolean) =>
  judge(wordLines, scores, heardHelp);
export const judgePhoto = (scores: Scores<PhotoKind>) => judge(photoLines, scores);

/** Throws for a score that is missing or odd, because then the service didn't really answer. */
function judge(
  lines: Readonly<Record<string, Lines>>,
  scores: Readonly<Record<string, unknown>>,
  heardHelp = false,
): Verdict {
  const scored = Object.entries(lines).map(([kind, line]) => {
    const score = scores[kind];
    if (typeof score !== "number" || !(score >= 0 && score <= 1))
      throw new Error("A score is missing");
    return { ...line, score };
  });
  const maybe = scored.filter(({ score, notSure }) => score >= notSure);
  const callForHelp = heardHelp || maybe.some(({ reason }) => reason === null);
  // "I'm bleeding" is not violence, and "she took too much heroin" can score as illegal. So both go up,
  // and an admin looks. A threat, a slur or sexual words with it are still refused, and our own list
  // has already refused a clear offer.
  const no = scored.find(
    ({ score, no, reason }) => score >= no && !(callForHelp && reason === "illegal_or_unsafe"),
  );
  if (no) return { answer: "no", reason: no.reason, isUrgent: no.isUrgent ?? false, callForHelp };
  if (callForHelp) return { answer: "not_sure", reason: null, isUrgent: false, callForHelp };
  const [first] = maybe;
  return first
    ? { answer: "not_sure", reason: first.reason, isUrgent: false, callForHelp }
    : { answer: "fine", reason: null, isUrgent: false, callForHelp };
}
