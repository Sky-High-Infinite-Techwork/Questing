// What must be true of a quest before it is saved. A post checks every part, and an edit only the
// parts it changed.
import type { QuestDetails } from "@questing/shared/actions/posting";
import { isFeatureEnabled } from "@questing/shared/flags/index";
import type { FlagName } from "@questing/shared/flags/names";
import { alwaysNeedsBackgroundCheck, isJobType } from "@questing/shared/job-types";
import { isInServiceArea, isServiceTown } from "@questing/shared/service-area";

import type { Prisma } from "../../prisma/generated/client.ts";
import { refusals } from "./refusals.ts";

const minute = 60_000;
/** A post can take a while to arrive on a weak signal. */
const slowSend = 10 * minute;
const longestHeadStartHours = 7 * 24;

export const allParts = ["place", "startsAt", "jobType", "headStart", "video", "people"] as const;
export type QuestPart = (typeof allParts)[number];

/** Which unfinished features this server has switched on. */
export type Flags = Readonly<Record<FlagName, boolean>>;

type Problem = (typeof refusals)[
  | "outsideArea"
  | "startsInPast"
  | "unknownJobType"
  | "headStartTooLong"
  | "videoOff"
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
