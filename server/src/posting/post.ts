// Posting a quest. It saves the whole quest once, or nothing.
import type { ActionResult, CheckedInput } from "@questing/shared/action";
import type * as contracts from "@questing/shared/actions/posting";

import type { PrismaClient } from "../../prisma/generated/client.ts";
import { allParts, findProblem, regularIds } from "./checks.ts";
import { toColumns } from "./columns.ts";
import { refusals } from "./refusals.ts";
import { saveRegulars, saveRepeatRule } from "./repeats.ts";

type Contract = typeof contracts.postQuest;

export function postQuest(
  db: PrismaClient,
  { postKey, quest, fromExtraWorkId }: CheckedInput<Contract>,
  posterId: string,
  now: Date,
): Promise<ActionResult<Contract>> {
  return db.$transaction(async (tx) => {
    // One post at a time for each person, so the same post sent twice at once is seen as a repeat.
    await tx.$queryRaw`SELECT 1 FROM "Account" WHERE "id" = ${posterId}::uuid FOR NO KEY UPDATE`;
    const earlier = await tx.quest.findUnique({
      where: { posterId_postKey: { posterId, postKey } },
    });
    if (earlier) return { ok: true, data: { questId: earlier.id, status: earlier.status } };

    const profile = await tx.profile.findUnique({ where: { accountId: posterId } });
    if (!profile?.idVerifiedAt) return refusals.idNotVerified;
    const problem = await findProblem(tx, posterId, quest, allParts, now);
    if (problem) return problem;
    if (fromExtraWorkId !== null) {
      const denied = await tx.extraWork.findFirst({
        where: { id: fromExtraWorkId, status: "denied", quest: { posterId } },
      });
      if (!denied) return refusals.extraWorkNotOpen;
    }

    const repeatId = await saveRepeatRule(tx, { posterId, repeatId: null }, quest.repeats, now);
    if (repeatId !== null) await saveRegulars(tx, repeatId, regularIds(quest), now);
    const { id, status } = await tx.quest.create({
      data: {
        ...toColumns(quest),
        posterId,
        postKey,
        createdAt: now,
        repeatId,
        tools: { create: quest.tools },
      },
    });
    if (fromExtraWorkId !== null) {
      await tx.extraWork.update({
        where: { id: fromExtraWorkId, status: "denied" },
        data: { status: "posted_as_new", newQuestId: id },
      });
    }
    return { ok: true, data: { questId: id, status } };
  });
}
