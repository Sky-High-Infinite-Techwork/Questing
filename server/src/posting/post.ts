// Posting a quest. It saves the whole quest once, or nothing.
import type { ActionResult, CheckedInput } from "@questing/shared/action";
import type * as contracts from "@questing/shared/actions/posting";

import type { Prisma, PrismaClient } from "../../prisma/generated/client.ts";
import { allParts, findProblem, pickedIds } from "./checks.ts";
import { toColumns } from "./columns.ts";
import { refusals } from "./refusals.ts";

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
    if (fromExtraWorkId !== null) return refusals.extraWorkNotOpen;

    const { id, status } = await tx.quest.create({
      data: {
        ...toColumns(quest),
        posterId,
        postKey,
        createdAt: now,
        repeatId: await startRepeat(tx, posterId, quest),
        tools: { create: quest.tools },
      },
    });
    return { ok: true, data: { questId: id, status } };
  });
}

/** Saves how the job repeats and who its regulars are. Null for a one-time job. */
async function startRepeat(
  tx: Prisma.TransactionClient,
  posterId: string,
  { repeats, audience }: CheckedInput<Contract>["quest"],
): Promise<string | null> {
  if (repeats === null) return null;
  const workerIds = audience.kind === "regulars" ? pickedIds(audience) : [];
  const { id } = await tx.questRepeat.create({
    data: {
      posterId,
      rule: repeats,
      regulars: { create: workerIds.map((workerId, position) => ({ workerId, position })) },
    },
  });
  return id;
}
