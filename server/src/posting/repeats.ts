// How a job repeats, and who its regulars are. Ended rules and regulars keep their rows, because chats
// and earlier visits point at them.
import type { QuestDetails } from "@questing/shared/actions/posting";

import type { Prisma } from "../../prisma/generated/client.ts";

/** Saves the rule and gives its id. Null for a job that never repeated. */
export async function saveRepeatRule(
  tx: Prisma.TransactionClient,
  { posterId, repeatId }: { posterId: string; repeatId: string | null },
  rule: QuestDetails["repeats"],
  now: Date,
): Promise<string | null> {
  if (rule === null) {
    if (repeatId !== null) {
      const where = { id: repeatId, endedAt: null };
      await tx.questRepeat.updateMany({ where, data: { endedAt: now } });
    }
    return repeatId;
  }
  if (repeatId === null) return (await tx.questRepeat.create({ data: { posterId, rule } })).id;
  await tx.questRepeat.update({ where: { id: repeatId }, data: { rule, endedAt: null } });
  return repeatId;
}

/** Makes these the job's regulars, in order. Anyone else's place ends. */
export async function saveRegulars(
  tx: Prisma.TransactionClient,
  repeatId: string,
  workerIds: string[],
  now: Date,
): Promise<void> {
  await tx.regular.updateMany({
    where: { repeatId, endedAt: null, workerId: { notIn: workerIds } },
    data: { endedAt: now },
  });
  // At most 20, the most the contract lets a poster name.
  for (const [position, workerId] of workerIds.entries()) {
    await tx.regular.upsert({
      where: { repeatId_workerId: { repeatId, workerId } },
      create: { repeatId, workerId, position },
      update: { position, endedAt: null },
    });
  }
}
