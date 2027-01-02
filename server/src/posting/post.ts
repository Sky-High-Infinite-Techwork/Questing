// Posting a quest. It saves the whole quest once, or nothing.
import type { ActionResult, CheckedInput } from "@questing/shared/action";
import type * as contracts from "@questing/shared/actions/posting";

import type { Prisma } from "../../prisma/generated/client.ts";
import { allParts, findProblem, regularIds, type Flags } from "./checks.ts";
import { toColumns } from "./columns.ts";
import { refusals } from "./refusals.ts";
import { saveRegulars, saveRepeatRule } from "./repeats.ts";

/** A post with nobody booked stays up this long, or until its job time passes if that is later. */
const staysUpMs = 30 * 24 * 60 * 60_000;

type Contract = typeof contracts.postQuest;

/** The accounts section's check. It gives the refusal, or null for an account in good standing. */
export type RefuseWhenPaused = (
  tx: Prisma.TransactionClient,
  accountId: string,
) => Promise<Extract<ActionResult<Contract>, { ok: false }> | null>;

export async function postQuest(
  tx: Prisma.TransactionClient,
  { postKey, quest, fromExtraWorkId }: CheckedInput<Contract>,
  posterId: string,
  now: Date,
  { flags, refuseWhenPaused }: { flags: Flags; refuseWhenPaused: RefuseWhenPaused },
): Promise<ActionResult<Contract>> {
  // One post at a time for each person, so the same post sent twice at once is seen as a repeat.
  // Pausing and closing take the same lock, so a post that waited for one of them is refused.
  await tx.$queryRaw`SELECT 1 FROM "Account" WHERE "id" = ${posterId}::uuid FOR NO KEY UPDATE`;
  const earlier = await tx.quest.findUnique({
    where: { posterId_postKey: { posterId, postKey } },
  });
  if (earlier) return { ok: true, data: { questId: earlier.id, status: earlier.status } };

  const profile = await tx.profile.findUnique({ where: { accountId: posterId } });
  if (!profile?.idVerifiedAt) return refusals.idNotVerified;
  const refusal = await refuseWhenPaused(tx, posterId);
  if (refusal) return refusal;
  const problem = await findProblem(tx, posterId, quest, allParts, now, flags);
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
      headStartFrom: now,
      expiresAt: new Date(now.getTime() + staysUpMs),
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
}
