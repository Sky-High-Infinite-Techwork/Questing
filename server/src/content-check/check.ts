// The one check on words and photos that other people will see.
import type { CommonFailure } from "@questing/shared/action";
import type { ContentPlace } from "@questing/shared/choices";
import { contentReasonLines } from "@questing/shared/content-reasons";

import { describeSafely } from "../actions/describe-safely.ts";
import { refuse } from "../actions/refuse.ts";
import { fileMissing, type FileSetup, photoAnswer, readStanding } from "../files/files.ts";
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
  const deadline = startDeadline(setup.waitMs ?? longestWaitMs);
  try {
    return await decide(setup, sent, deadline);
  } catch (error) {
    console.error(`The check on words and photos can't answer: ${describeSafely(error)}`);
    return { answer: "waiting", failure: refuse("not_checked_yet") };
  } finally {
    deadline.end();
  }
}

interface Deadline {
  /** Gives the work's answer, or throws when the time is up. The work itself may still be running. */
  within<T>(work: Promise<T>): Promise<T>;
  /**
   * Throws once the person has their answer. Work that is still running calls it right before it sends
   * or saves anything, so nothing leaves our server and no late answer counts after that.
   */
  mustBeOpen(): void;
  end(): void;
}

function startDeadline(waitMs: number): Deadline {
  const late = new Error("The check on words and photos took too long");
  let isOpen = true;
  let timer: NodeJS.Timeout | undefined;
  const tooLong = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      isOpen = false;
      reject(late);
    }, waitMs);
  });
  // It may end while nothing waits for it.
  tooLong.catch(() => undefined);
  return {
    within: (work) => Promise.race([work, tooLong]),
    mustBeOpen: () => {
      if (!isOpen) throw late;
    },
    end: () => {
      isOpen = false;
      clearTimeout(timer);
    },
  };
}

/** Throws when it can't be sure. */
async function decide(
  setup: ContentCheckSetup,
  { accountId, place, words, fileIds }: Sent<readonly string[]>,
  deadline: Deadline,
): Promise<Answer<Refused>> {
  const ids = [...new Set(fileIds)];
  const files = await deadline.within(
    setup.db.storedFile.findMany({
      where: { id: { in: ids }, ownerId: accountId, arrivedAt: { not: null } },
      select: { id: true, storageKey: true, contentCheck: { select: photoAnswer } },
    }),
  );
  if (files.length !== ids.length) return { answer: "refused", failure: fileMissing };
  if (files.some(({ contentCheck }) => readStanding(contentCheck) === "stopped")) return badPhoto;

  const text = words
    .map((box) => box.text.trim())
    .filter((typed) => typed !== "")
    .join("\n");
  // A photo that passed is never sent again.
  const photos = files.filter(({ contentCheck }) => readStanding(contentCheck) === "unchecked");
  if (text === "" && photos.length === 0) return fine;

  if (!(await deadline.within(maySend(setup, accountId)))) return notAgreed;
  if (text !== "") {
    deadline.mustBeOpen();
    const verdict = await deadline.within(
      timed("words", async () => judgeWords(await setup.moderation.scoreWords(text))),
    );
    if (isRefused(verdict, whenNotSure.words)) return badWords(verdict);
  }

  // Each photo has the deadline to itself, so a silent one can't hide what another one said.
  const checks = await Promise.allSettled(
    photos.map((photo) =>
      deadline.within(checkOnePhoto(setup, { accountId, place }, photo, deadline)),
    ),
  );
  const answers = checks.flatMap((each) => (each.status === "fulfilled" ? [each.value] : []));
  // One clear no is an answer, even when another photo got none.
  const refused = answers.find(({ answer }) => answer === "refused");
  if (refused) return refused;
  const waiting = answers.find(({ answer }) => answer === "waiting");
  if (waiting) return waiting;
  const failed = checks.find((each) => each.status === "rejected");
  if (failed) throw failed.reason;
  return fine;
}

/**
 * Whether what this person sends may go to the service now. Ask it right before every call, because
 * they can take their yes back at any time. That stops the next call, not one that is under way.
 */
async function maySend({ db, moderation }: ContentCheckSetup, accountId: string): Promise<boolean> {
  if (!moderation.leavesOurServer) return true;
  // The newest answer counts. Of two at the very same moment, a no comes first, then the older words.
  const newest = await db.checkAgreement.findFirst({
    where: { accountId },
    orderBy: [{ answeredAt: "desc" }, { version: { sort: "asc", nulls: "first" } }],
    select: { version: true },
  });
  return newest?.version === agreementVersion;
}

/**
 * The saved answer is what takeFile goes by, so it decides here too. It can change while this waits:
 * an admin may hold the photo, or a second tap may check it first.
 */
async function checkOnePhoto(
  setup: ContentCheckSetup,
  from: Pick<Sent<[]>, "accountId" | "place">,
  { id, storageKey }: { readonly id: string; readonly storageKey: string },
  deadline: Deadline,
): Promise<Answer<"photo_not_allowed">> {
  const { db, store, clock, moderation } = setup;
  const findStanding = async () =>
    readStanding(await db.contentCheck.findUnique({ where: { fileId: id }, select: photoAnswer }));
  if (!store) throw new Error("There is no file store");
  const photo = await store.read(storageKey);
  if (!photo) throw new Error("The store has lost a photo");

  const [before, isAgreed] = await Promise.all([findStanding(), maySend(setup, from.accountId)]);
  if (before !== "unchecked") return before === "passed" ? fine : badPhoto;
  if (!isAgreed) return notAgreed;
  deadline.mustBeOpen();
  const verdict = await timed("photo", async () => judgePhoto(await moderation.scorePhoto(photo)));
  deadline.mustBeOpen();

  const isBad = isRefused(verdict, whenNotSure.photo);
  if (!isBad) {
    // Saved at once, so a later try doesn't send it again.
    const { answer, reason } = verdict;
    const now = clock();
    const answered = { answer, reason, rulesVersion, answeredAt: now };
    const { count } = await db.contentCheck.createMany({
      data: { ...from, fileId: id, ...answered, createdAt: now },
      skipDuplicates: true,
    });
    // There is a row already. Only one that still waits for its answer gets this one.
    if (count === 0) {
      await db.contentCheck.updateMany({
        where: { fileId: id, answer: null, letUp: null, urgent: false, heldAt: null },
        data: answered,
      });
    }
  }
  const after = await findStanding();
  if (after === "passed") return fine;
  if (after === "stopped" || isBad) return badPhoto;
  throw new Error("The answer on a photo wasn't saved");
}

const fine = { answer: "fine" } as const;
const notAgreed = { answer: "waiting", failure: refuse("check_not_agreed") } as const;
/** Every photo that can't go up gets this same line, so it never gives away a hold. */
const badPhoto = {
  answer: "refused",
  failure: {
    ok: false,
    code: "photo_not_allowed",
    message: contentReasonLines.photo_not_allowed,
  },
} as const;

function isRefused({ answer }: Verdict, notSure: "goes_up" | "stays_back"): boolean {
  return answer === "no" || (answer === "not_sure" && notSure === "stays_back");
}

function badWords({ reason }: Verdict): Answer<"words_not_allowed"> {
  const message = contentReasonLines[reason ?? "illegal_or_unsafe"];
  return { answer: "refused", failure: { ok: false, code: "words_not_allowed", message } };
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
