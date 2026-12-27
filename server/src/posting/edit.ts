// Editing a quest nobody was hired for yet. The poster sends the whole quest as it should now read.
import { isDeepStrictEqual } from "node:util";

import type { ActionResult, CheckedInput } from "@questing/shared/action";
import type * as contracts from "@questing/shared/actions/posting";

import type { PrismaClient } from "../../prisma/generated/client.ts";
import {
  allParts,
  findProblem,
  needsBackgroundCheck,
  pickedIds,
  regularIds,
  type QuestPart,
} from "./checks.ts";
import { toColumns } from "./columns.ts";
import { refusals } from "./refusals.ts";
import { saveRegulars, saveRepeatRule } from "./repeats.ts";
import { sortTools, toDetails, withDetails } from "./rows.ts";

type Contract = typeof contracts.editQuest;
type QuestDetails = contracts.QuestDetails;

export function editQuest(
  db: PrismaClient,
  { questId, quest }: CheckedInput<Contract>,
  posterId: string,
  now: Date,
): Promise<ActionResult<Contract>> {
  return db.$transaction(async (tx) => {
    // Hiring and new offers wait for this lock, so neither can slip in while the terms change.
    await tx.$queryRaw`SELECT 1 FROM "Quest" WHERE "id" = ${questId}::uuid AND "posterId" = ${posterId}::uuid FOR UPDATE`;
    const saved = await tx.quest.findUnique({
      where: { id: questId, posterId },
      include: withDetails,
    });
    if (!saved) return refusals.questGone;
    if (saved.status === "done" || saved.status === "canceled") return refusals.questClosed;
    const isWaiting = saved.status === "open" || saved.status === "private";
    if (!isWaiting || saved.hiredWorkerId !== null) return refusals.alreadyHired;
    if (quest.kind !== saved.kind) return refusals.kindCannotChange;

    const before = tidy(toDetails(saved));
    const after = tidy(quest);
    const done = { ok: true, data: { questId: saved.id } } as const;
    if (isDeepStrictEqual(before, after)) return done;

    const changed = allParts.filter(
      (part) => !isDeepStrictEqual(partOf[part](before), partOf[part](after)),
    );
    const problem = await findProblem(tx, posterId, after, changed, now);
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
        repeatId,
        tools: { deleteMany: {}, create: after.tools },
      },
    });
    return done;
  });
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
  headStart: ({ audience }) => audience.kind === "favorites_first" && audience.headStartHours,
  video: ({ proof }) => proof.video,
  people: ({ audience }) => [audience.kind, pickedIds(audience)],
};

/** The terms an offer doesn't record, so they can't change under someone who offered. */
function offeredOn(quest: QuestDetails) {
  return {
    payUnit: quest.kind === "paid" && quest.payUnit,
    hiringMode: quest.hiring.mode,
    needsCheck: quest.needsCheck,
  };
}
