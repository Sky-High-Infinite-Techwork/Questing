// Saves work for later, in the caller's transaction. So the work exists only if the change does.
import type { Job, Prisma } from "../../prisma/generated/client.ts";

type JobName = Pick<Job, "kind" | "key">;

/**
 * The same kind and key is one job, so scheduling it again moves it, and a stuck one starts over.
 * If it is running right now, it runs once more after that.
 */
export async function schedule(
  tx: Prisma.TransactionClient,
  { kind, key, runAt }: JobName & Pick<Job, "runAt">,
): Promise<void> {
  const fresh = { runAt, attempts: 0, scheduledAgain: true, stuckAt: null };
  await tx.job.upsert({
    where: { kind_key: { kind, key } },
    create: { kind, key, ...fresh },
    update: fresh,
  });
}

/** Stops a job that waits. One that is running goes on, which is why a job checks first. */
export async function unschedule(
  tx: Prisma.TransactionClient,
  { kind, key }: JobName,
): Promise<void> {
  await tx.job.deleteMany({ where: { kind, key } });
}
