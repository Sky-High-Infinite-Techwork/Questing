// The one check on words and photos that other people will see.
import type { CommonFailure } from "@questing/shared/action";
import type { ContentPlace } from "@questing/shared/choices";
import { contentReasonLines } from "@questing/shared/content-reasons";

import { describeSafely } from "../actions/describe-safely.ts";
import { refuse } from "../actions/refuse.ts";
import { fileMissing, type FileSetup } from "../files/files.ts";
import type { Services } from "../services/slots.ts";
import { judgePhoto, judgeWords, rulesVersion, type Verdict, whenNotSure } from "./rules.ts";

/**
 * The words people say yes to before anything goes to another company. Count it up when they change,
 * and everyone is asked again.
 */
export const agreementVersion = 1;

/**
 * For the words and every photo together. The app waits 20 seconds for an answer, and saving may take
 * 17 of them.
 */
const longestWaitMs = 5_000;

export interface ContentCheckSetup extends FileSetup {
  readonly moderation: Services["moderation"];
  /** Only a test sets it. */
  readonly waitMs?: number;
}

interface Sent<FileIds extends readonly string[]> {
  readonly accountId: string;
  readonly place: ContentPlace;
  /** Every box the person typed in, also the ones that didn't change, so they are read together. */
  readonly words: readonly { readonly field: string; readonly text: string }[];
  /** Each must have passed checkArrived. */
  readonly fileIds: FileIds;
}

interface Failure<Code extends string> {
  readonly ok: false;
  readonly code: Code;
  readonly message: string;
}

type Waiting = Extract<CommonFailure, "not_checked_yet" | "check_not_agreed">;
type Refused = "words_not_allowed" | "photo_not_allowed" | "file_missing";

type Answer<Code extends Refused> =
  | { readonly answer: "fine" }
  | { readonly answer: "refused"; readonly failure: Failure<Code> }
  /** The check can't answer, or the person hasn't said yes to it. The same request runs again later. */
  | { readonly answer: "waiting"; readonly failure: Failure<Waiting> };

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
  sent: Sent<readonly string[]>,
): Promise<Answer<Refused>> {
  let timer: NodeJS.Timeout | undefined;
  const tooLong = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error("The check on words and photos took too long"));
    }, setup.waitMs ?? longestWaitMs);
  });
  try {
    return await Promise.race([decide(setup, sent), tooLong]);
  } catch (error) {
    console.error(`The check on words and photos can't answer: ${describeSafely(error)}`);
    return { answer: "waiting", failure: refuse("not_checked_yet") };
  } finally {
    clearTimeout(timer);
  }
}

/** Throws when it can't be sure. */
async function decide(
  setup: ContentCheckSetup,
  { accountId, place, words, fileIds }: Sent<readonly string[]>,
): Promise<Answer<Refused>> {
  const ids = [...new Set(fileIds)];
  const files = await setup.db.storedFile.findMany({
    where: { id: { in: ids }, ownerId: accountId, arrivedAt: { not: null } },
    select: { id: true, storageKey: true, contentCheck: { select: { answer: true } } },
  });
  if (files.length !== ids.length) return { answer: "refused", failure: fileMissing };

  const text = words
    .map((box) => box.text.trim())
    .filter((typed) => typed !== "")
    .join("\n");
  // A photo that passed is never sent again.
  const photos = files.filter(({ contentCheck }) => contentCheck?.answer !== "fine");
  if (text === "" && photos.length === 0) return { answer: "fine" };

  if (setup.moderation.leavesOurServer && !(await hasAgreed(setup, accountId))) {
    return { answer: "waiting", failure: refuse("check_not_agreed") };
  }

  if (text !== "") {
    const verdict = await timed("words", async () =>
      judgeWords(await setup.moderation.scoreWords(text)),
    );
    if (isRefused(verdict, whenNotSure.words)) {
      return { answer: "refused", failure: refusal("words_not_allowed", verdict) };
    }
  }

  const checks = await Promise.allSettled(
    photos.map((photo) => checkOnePhoto(setup, { accountId, place }, photo)),
  );
  // One clear no is an answer, even when another photo got none.
  const refused = checks.find((each) => each.status === "fulfilled" && each.value !== null);
  if (refused?.status === "fulfilled" && refused.value) {
    return { answer: "refused", failure: refused.value };
  }
  const failed = checks.find((each) => each.status === "rejected");
  if (failed) throw failed.reason;
  return { answer: "fine" };
}

/** The newest answer counts, so a yes that was taken back is a no. */
async function hasAgreed({ db }: ContentCheckSetup, accountId: string): Promise<boolean> {
  const newest = await db.checkAgreement.findFirst({
    where: { accountId },
    orderBy: { answeredAt: "desc" },
    select: { version: true },
  });
  return newest?.version === agreementVersion;
}

/** Null when it passed. That is saved at once, so a later try doesn't send it again. */
async function checkOnePhoto(
  { db, store, clock, moderation }: ContentCheckSetup,
  from: Pick<Sent<[]>, "accountId" | "place">,
  { id, storageKey }: { readonly id: string; readonly storageKey: string },
): Promise<Failure<"photo_not_allowed"> | null> {
  if (!store) throw new Error("There is no file store");
  const photo = await store.read(storageKey);
  if (!photo) throw new Error("The store has lost a photo");
  const verdict = await timed("photo", async () => judgePhoto(await moderation.scorePhoto(photo)));
  if (isRefused(verdict, whenNotSure.photo)) return refusal("photo_not_allowed", verdict);
  const { answer, reason } = verdict;
  const now = clock();
  await db.contentCheck.createMany({
    data: { ...from, fileId: id, answer, reason, rulesVersion, answeredAt: now, createdAt: now },
    // Two taps at once can both check it. The first answer stays.
    skipDuplicates: true,
  });
  return null;
}

function isRefused({ answer }: Verdict, notSure: "goes_up" | "stays_back"): boolean {
  return answer === "no" || (answer === "not_sure" && notSure === "stays_back");
}

function refusal<Code extends Refused>(code: Code, { reason }: Verdict): Failure<Code> {
  return { ok: false, code, message: contentReasonLines[reason ?? "illegal_or_unsafe"] };
}

/** Logs the answer and how long it took. Never the words, the photo, the scores or the person. */
async function timed(what: "words" | "photo", ask: () => Promise<Verdict>): Promise<Verdict> {
  const from = performance.now();
  const verdict = await ask();
  const ms = Math.round(performance.now() - from);
  const reason = verdict.reason ? ` (${verdict.reason})` : "";
  console.info(
    `Checked ${what}: ${verdict.answer}${reason} in ${String(ms)} ms, rules ${String(rulesVersion)}`,
  );
  return verdict;
}
