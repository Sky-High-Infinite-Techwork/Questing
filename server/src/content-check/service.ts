// Every call to the outside service goes through here: how long it may take, and whether an answer
// came, for noticing an outage. Whether it may be made is in look.ts and hourly-limit.ts.
import type { CommonFailure } from "@questing/shared/action";

import type { FileSetup } from "../files/files.ts";
import type { Services } from "../services/slots.ts";
import { rulesVersion, type Verdict } from "./rules.ts";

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
  /** The secret for the marks of words. Without it, nothing typed can be checked, so it waits. */
  readonly wordKey: string | undefined;
  /** Only a test sets it. */
  readonly waitMs?: number;
}

export type WaitingCode = Extract<CommonFailure, "not_checked_yet" | "check_not_agreed">;

/** The time that everything in one check shares. */
export interface Deadline {
  /** Gives the work's answer, or throws when the time is up. The work itself may still be running. */
  within<T>(work: Promise<T>): Promise<T>;
  /**
   * Throws once the person has their answer. Work that is still running calls it right before it sends
   * or saves anything, so nothing leaves our server and no late answer counts after that.
   */
  mustBeOpen(): void;
  end(): void;
}

export function startDeadline({ waitMs = longestWaitMs }: ContentCheckSetup): Deadline {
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

/** Room for one call in the hour. It comes from hourly-limit.ts. */
export interface Place {
  readonly id: string;
  isUsed: boolean;
}

/**
 * Throws when there is no usable answer in time. Call it right after a look that found no obstacle,
 * with no wait in between.
 */
export async function askService(
  { db }: ContentCheckSetup,
  {
    place,
    what,
    deadline,
  }: {
    readonly place: Place;
    readonly what: "words" | "photo";
    readonly deadline: Deadline;
  },
  ask: () => Promise<Verdict>,
): Promise<Verdict> {
  deadline.mustBeOpen();
  place.isUsed = true;
  const from = performance.now();
  try {
    const verdict = await deadline.within(ask());
    logAnswer(what, verdict, `in ${String(Math.round(performance.now() - from))} ms`);
    return verdict;
  } catch (error) {
    await db.moderationCall.updateMany({ where: { id: place.id }, data: { answered: false } });
    throw error;
  }
}

/** Never the words, the photo, the scores or the person. */
export function logAnswer(what: "words" | "photo", { answer, reason }: Verdict, how: string): void {
  const why = reason ? ` (${reason})` : "";
  console.info(`Checked ${what}: ${answer}${why} ${how}, rules ${String(rulesVersion)}`);
}
