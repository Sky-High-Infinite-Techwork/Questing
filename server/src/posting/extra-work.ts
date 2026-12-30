// Asking the hired worker for extra work. It never changes the job they agreed to.
import type { ActionResult, CheckedInput } from "@questing/shared/action";
import type * as contracts from "@questing/shared/actions/posting";
import { extraWorkLimits, isWholeDollarsWithin } from "@questing/shared/posting-limits";

import type { Prisma } from "../../prisma/generated/client.ts";
import { notify } from "../notify/notify.ts";
import { extraWorkWaiting, refusals } from "./refusals.ts";
import { firstNameOf } from "./rows.ts";

type Contract = typeof contracts.addExtraWork;

const live = ["booked", "on_the_way", "working"];

export async function addExtraWork(
  tx: Prisma.TransactionClient,
  { questId, description, addedPayCents }: CheckedInput<Contract>,
  posterId: string,
  now: Date,
): Promise<ActionResult<Contract>> {
  // One ask at a time, so two sent at once can't both get in.
  await tx.$queryRaw`SELECT 1 FROM "Quest" WHERE "id" = ${questId}::uuid AND "posterId" = ${posterId}::uuid FOR UPDATE`;
  const quest = await tx.quest.findUnique({
    where: { id: questId, posterId },
    include: {
      poster: { include: { profile: true } },
      hiredWorker: { include: { profile: true } },
    },
  });
  if (!quest) return refusals.questGone;
  if (!quest.hiredWorker || !live.includes(quest.status)) return refusals.jobNotLive;
  if (quest.kind === "help" && addedPayCents > 0) return refusals.helpHasNoPay;
  if (quest.kind === "paid" && !isWholeDollarsWithin(addedPayCents, extraWorkLimits)) {
    return refusals.extraPayOutsideLimits;
  }

  const workerId = quest.hiredWorker.id;
  const waiting = await tx.extraWork.findFirst({
    where: { questId, workerId, status: "pending" },
  });
  if (waiting) {
    // The same ask again means its answer got lost.
    const isRepeat = waiting.description === description && waiting.addedPayCents === addedPayCents;
    return isRepeat
      ? { ok: true, data: { extraWorkId: waiting.id } }
      : extraWorkWaiting(firstNameOf(quest.hiredWorker));
  }
  const { id } = await tx.extraWork.create({
    data: { questId, workerId, description, addedPayCents, createdAt: now },
  });
  await notify(tx, {
    accountId: workerId,
    questId,
    kind: "extra_work_asked",
    line: `${firstNameOf(quest.poster)} asked for extra work on “${quest.title}”.`,
    eventKey: `extra_work_asked/${id}`,
  });
  return { ok: true, data: { extraWorkId: id } };
}
