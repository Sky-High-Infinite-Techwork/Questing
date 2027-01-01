// What must be true of a quest before it is saved. A post checks every part, and an edit only the
// parts it changed.
import type { QuestDetails } from "@questing/shared/actions/posting";
import { isFeatureEnabled } from "@questing/shared/flags/index";
import type { FlagName } from "@questing/shared/flags/names";
import { alwaysNeedsBackgroundCheck, isJobType } from "@questing/shared/job-types";
import {
  claimRanges,
  isWholeDollarsWithin,
  jobHours,
  jobMonthsAhead,
  jobTimeZone,
  payLimits,
} from "@questing/shared/posting-limits";
import { isInServiceArea, isServiceTown } from "@questing/shared/service-area";

import type { Prisma } from "../../prisma/generated/client.ts";
import { refusals } from "./refusals.ts";

const minute = 60_000;
const hour = 60 * minute;
/** A post can take a while to arrive on a weak signal. */
const slowSend = 10 * minute;
const longestHeadStartHours = 7 * 24;

/** In the order they are checked, so the first problem found is always the same one. */
export const allParts = [
  "place",
  "startsAt",
  "jobType",
  "hours",
  "daysAhead",
  "claimRange",
  "pay",
  "headStart",
  "video",
  "favorites",
  "regulars",
  "people",
] as const;
export type QuestPart = (typeof allParts)[number];

/**
 * Which unfinished features this server has switched on. The last two are off until the parts that
 * build them add their names to the shared list, and then each follows its own switch.
 */
export type Flags = Readonly<
  Record<FlagName, boolean> & Partial<Record<"favorites" | "regulars", boolean>>
>;

type Problem = (typeof refusals)[
  | "outsideArea"
  | "startsInPast"
  | "unknownJobType"
  | "outsideHours"
  | "tooFarAhead"
  | "claimRangeOff"
  | "payOutsideLimits"
  | "headStartTooLong"
  | "videoOff"
  | "favoritesOff"
  | "regularsOff"
  | "workerUnavailable"];

/** The first thing wrong with the given parts, or null. */
export async function findProblem(
  tx: Prisma.TransactionClient,
  posterId: string,
  quest: QuestDetails,
  parts: readonly QuestPart[],
  now: Date,
  flags: Flags,
): Promise<Problem | null> {
  const { place, startsAt, jobType, audience, proof } = quest;
  if (parts.includes("place") && !isOpenAt(place)) return refusals.outsideArea;
  if (parts.includes("startsAt") && Date.parse(startsAt) < now.getTime() - slowSend) {
    return refusals.startsInPast;
  }
  if (parts.includes("jobType") && !isJobType(jobType)) return refusals.unknownJobType;
  if (parts.includes("hours") && !isInsideJobHours(quest)) return refusals.outsideHours;
  if (parts.includes("daysAhead") && isTooFarAhead(startsAt, now)) return refusals.tooFarAhead;
  if (parts.includes("claimRange") && !hasOpenClaimRange(quest)) return refusals.claimRangeOff;
  if (parts.includes("pay") && !hasAllowedPay(quest)) return refusals.payOutsideLimits;
  if (
    parts.includes("headStart") &&
    audience.kind === "favorites_first" &&
    audience.headStartHours > longestHeadStartHours
  ) {
    return refusals.headStartTooLong;
  }
  // The switch stays off until a video's hidden location is proven gone on real phones.
  if (parts.includes("video") && proof.video && !isFeatureEnabled("video", flags)) {
    return refusals.videoOff;
  }
  if (
    parts.includes("favorites") &&
    audience.kind === "favorites_first" &&
    !isFeatureEnabled("favorites", flags)
  ) {
    return refusals.favoritesOff;
  }
  // Nothing makes the next visit of a repeating job yet, so only its first day would exist. Regulars
  // always repeat, so this covers them too.
  if (
    parts.includes("regulars") &&
    quest.repeats !== null &&
    !isFeatureEnabled("regulars", flags)
  ) {
    return refusals.regularsOff;
  }
  if (parts.includes("people") && !(await canAskPeople(tx, posterId, audience))) {
    return refusals.workerUnavailable;
  }
  return null;
}

/** Some kinds of work always need the check, whatever the phone sent. */
export function needsBackgroundCheck({ needsCheck, jobType }: QuestDetails): boolean {
  return needsCheck || (isJobType(jobType) && alwaysNeedsBackgroundCheck(jobType));
}

/** The people named in an audience, in order. The database writes ids in small letters. */
export function pickedIds(audience: QuestDetails["audience"]): string[] {
  if (audience.kind === "regulars") return audience.workerIds.map((id) => id.toLowerCase());
  if (audience.kind === "favorites_first" && audience.workerId !== null) {
    return [audience.workerId.toLowerCase()];
  }
  return [];
}

/** The regulars a quest names, the primary first. */
export function regularIds({ audience }: QuestDetails): string[] {
  return audience.kind === "regulars" ? pickedIds(audience) : [];
}

function isOpenAt(place: QuestDetails["place"]): boolean {
  return isServiceTown(place.town) && place.state === "WY" && isInServiceArea(place);
}

const jobClock = new Intl.DateTimeFormat("en-US", {
  timeZone: jobTimeZone,
  hourCycle: "h23",
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
  second: "numeric",
});

/** What a calendar and a clock at the job would show, whatever time zone this server is in. */
function atTheJob(time: Date) {
  const shown = new Map(jobClock.formatToParts(time).map(({ type, value }) => [type, value]));
  const read = (part: Intl.DateTimeFormatPartTypes) => Number(shown.get(part));
  return {
    /** Counts up by one each month, across years. */
    month: read("year") * 12 + read("month"),
    day: read("day"),
    sinceMidnight:
      read("hour") * hour +
      read("minute") * minute +
      read("second") * 1000 +
      time.getUTCMilliseconds(),
  };
}

function isInsideJobHours({ startsAt, endsAt }: QuestDetails): boolean {
  const start = atTheJob(new Date(startsAt));
  const end = atTheJob(new Date(endsAt));
  return (
    start.month === end.month &&
    start.day === end.day &&
    start.sinceMidnight >= jobHours.earliestStart * hour &&
    end.sinceMidnight <= jobHours.latestEnd * hour &&
    Date.parse(endsAt) - Date.parse(startsAt) >= jobHours.leastMinutes * minute
  );
}

function isTooFarAhead(startsAt: string, now: Date): boolean {
  return atTheJob(new Date(startsAt)).month > atTheJob(now).month + jobMonthsAhead;
}

/** Null means nobody can claim the job on the way, so there is no range to check. */
function hasOpenClaimRange({ hiring }: QuestDetails): boolean {
  if (hiring.mode !== "first_come" || hiring.claimRangeMinutes === null) return true;
  return (claimRanges as readonly number[]).includes(hiring.claimRangeMinutes);
}

function hasAllowedPay(quest: QuestDetails): boolean {
  return quest.kind === "help" || isWholeDollarsWithin(quest.payCents, payLimits[quest.payUnit]);
}

async function canAskPeople(
  tx: Prisma.TransactionClient,
  posterId: string,
  audience: QuestDetails["audience"],
): Promise<boolean> {
  if (audience.kind === "everyone") return true;
  const reachable = {
    deletedAt: null,
    blocking: { none: { blockedId: posterId } },
    blockedBy: { none: { blockerId: posterId } },
  };
  const isFavorite = { favoritedBy: { some: { accountId: posterId } } };
  const ids = pickedIds(audience);
  if (ids.length === 0) {
    return (await tx.account.count({ where: { ...reachable, ...isFavorite } })) > 0;
  }
  const found = await tx.account.count({
    where: {
      ...reachable,
      id: { in: ids, not: posterId },
      OR: [
        isFavorite,
        { historyAsFirst: { some: { secondId: posterId, jobsDone: { gt: 0 } } } },
        { historyAsSecond: { some: { firstId: posterId, jobsDone: { gt: 0 } } } },
      ],
    },
  });
  return found === ids.length;
}
