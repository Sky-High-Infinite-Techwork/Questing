// Editing a quest nobody was hired for yet. The poster sends the whole quest as it should now read.
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

import type { ActionResult, CheckedInput } from "@questing/shared/action";
import type * as contracts from "@questing/shared/actions/posting";

import { Prisma, type Quest } from "../../prisma/generated/client.ts";
import { notify, type News } from "../notify/notify.ts";
import {
  allParts,
  findProblem,
  needsBackgroundCheck,
  pickedIds,
  regularIds,
  type Flags,
  type QuestPart,
} from "./checks.ts";
import { toColumns } from "./columns.ts";
import { refusals } from "./refusals.ts";
import { saveRegulars, saveRepeatRule } from "./repeats.ts";
import { firstNameOf, sortTools, toDetails, withDetails } from "./rows.ts";
import { areBlocked } from "./visibility.ts";

type Contract = typeof contracts.editQuest;
type QuestDetails = contracts.QuestDetails;

export async function editQuest(
  tx: Prisma.TransactionClient,
  { questId, quest }: CheckedInput<Contract>,
  posterId: string,
  now: Date,
  flags: Flags,
): Promise<ActionResult<Contract>> {
  // Hiring and new offers wait for this lock, so neither can slip in while the terms change.
  await tx.$queryRaw`SELECT 1 FROM "Quest" WHERE "id" = ${questId}::uuid AND "posterId" = ${posterId}::uuid FOR UPDATE`;
  const saved = await tx.quest.findUnique({
    where: { id: questId, posterId },
    include: { ...withDetails, poster: { include: { profile: true } } },
  });
  if (!saved) return refusals.questGone;
  if (saved.status === "done" || saved.status === "canceled") return refusals.questClosed;
  const isWaiting = saved.status === "open" || saved.status === "private";
  if (!isWaiting || saved.hiredWorkerId !== null) return refusals.alreadyHired;
  if (quest.kind !== saved.kind) return refusals.kindCannotChange;
  if (saved.hiringMode === "first_come" && quest.hiring.mode !== "first_come") {
    return refusals.firstComeStays;
  }

  const before = tidy(toDetails(saved));
  const after = tidy(quest);
  const done = { ok: true, data: { questId: saved.id } } as const;
  if (isDeepStrictEqual(before, after)) return done;

  const changed = allParts.filter(
    (part) => !isDeepStrictEqual(partOf[part](before), partOf[part](after)),
  );
  const problem = await findProblem(tx, posterId, after, changed, now, flags);
  if (problem) return problem;
  if (saved._count.offers > 0 && !isDeepStrictEqual(offeredOn(before), offeredOn(after))) {
    return refusals.offersWaiting;
  }

  let { repeatId } = saved;
  if (before.repeats !== after.repeats) {
    repeatId = await saveRepeatRule(tx, saved, after.repeats, now);
  }
  if (changed.includes("people") && repeatId !== null) {
    await saveRegulars(tx, repeatId, regularIds(after), now);
  }
  await tx.quest.update({
    where: { id: saved.id },
    data: {
      ...toColumns(after),
      ...(startsHeadStart(before, after) && { headStartFrom: now }),
      repeatId,
      tools: { deleteMany: {}, create: after.tools },
    },
  });
  // They offered under the old title, so that is the name they know.
  const line = `${firstNameOf(saved.poster)} changed “${saved.title}”. Check the pay and time.`;
  // Each edit is its own news, so it gets its own id.
  const eventKey = `quest_changed/${saved.id}/${randomUUID()}`;
  await tellOfferers(tx, saved, { kind: "quest_changed", line, eventKey });
  return done;
}

/** Tells everyone whose offer is waiting, except where a block or a deleted account is in the way. */
export async function tellOfferers(
  tx: Prisma.TransactionClient,
  quest: Pick<Quest, "id" | "posterId">,
  news: Pick<News, "kind" | "line" | "eventKey">,
): Promise<void> {
  const offerers = await tx.$queryRaw<{ id: string }[]>`
    SELECT a."id" FROM "Offer" o JOIN "Account" a ON a."id" = o."workerId"
    WHERE o."questId" = ${quest.id}::uuid AND o."status" = 'waiting' AND a."deletedAt" IS NULL
      AND NOT ${areBlocked(Prisma.sql`${quest.posterId}::uuid`, Prisma.sql`a."id"`)}`;
  for (const { id } of offerers) {
    await notify(tx, { accountId: id, questId: quest.id, ...news });
  }
}

/** One way to write a quest down, so two can be compared. */
function tidy(quest: QuestDetails): QuestDetails {
  const { audience } = quest;
  const [first = null] = pickedIds(audience);
  return {
    ...quest,
    startsAt: new Date(quest.startsAt).toISOString(),
    endsAt: new Date(quest.endsAt).toISOString(),
    needsCheck: needsBackgroundCheck(quest),
    tools: sortTools(quest.tools),
    audience:
      audience.kind === "regulars"
        ? { ...audience, workerIds: pickedIds(audience) }
        : audience.kind === "favorites_first"
          ? { ...audience, workerId: first }
          : audience,
  };
}

/** What each part of a quest rests on. Only a part that changed is checked again. */
const partOf: Record<QuestPart, (quest: QuestDetails) => unknown> = {
  place: ({ place }) => place,
  startsAt: ({ startsAt }) => startsAt,
  jobType: ({ jobType }) => jobType,
  hours: startAndEnd,
  daysAhead: startAndEnd,
  claimRange: ({ hiring }) => hiring.mode === "first_come" && hiring.claimRangeMinutes,
  pay: (quest) => quest.kind === "paid" && [quest.payCents, quest.payUnit],
  headStart: ({ audience }) => audience.kind === "favorites_first" && audience.headStartHours,
  video: ({ proof }) => proof.video,
  favorites: ({ audience }) => audience.kind === "favorites_first",
  regulars: ({ repeats, audience }) => [repeats, audience.kind === "regulars"],
  people: ({ audience }) => [audience.kind, pickedIds(audience)],
};

function startAndEnd({ startsAt, endsAt }: QuestDetails) {
  return [startsAt, endsAt];
}

/** A changed head start counts from the edit. On an older post it could be over before it began. */
function startsHeadStart(before: QuestDetails, after: QuestDetails): boolean {
  return (
    after.audience.kind === "favorites_first" && !isDeepStrictEqual(before.audience, after.audience)
  );
}

/** The terms an offer doesn't record, so they can't change under someone who offered. */
function offeredOn(quest: QuestDetails) {
  return {
    payUnit: quest.kind === "paid" && quest.payUnit,
    hiringMode: quest.hiring.mode,
    needsCheck: quest.needsCheck,
  };
}
