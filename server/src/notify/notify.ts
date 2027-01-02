// Tells a person that something happened: a line in their notifications, and a push to their phone.
import type { Notification, Prisma, PrismaClient } from "../../prisma/generated/client.ts";
import type { JobKind } from "../jobs/run-jobs.ts";
import { schedule } from "../jobs/schedule.ts";
import type { Services } from "../services/slots.ts";

/** Anyone near the phone can read a push, so it never says what happened or to whom. */
const pushText = "Something changed on one of your quests.";

export interface News extends Pick<Notification, "accountId" | "kind" | "eventKey"> {
  readonly questId?: string;
  /** What the person reads in the app. */
  readonly line: string;
}

/**
 * Tells one person, in the caller's transaction. `eventKey` names the one thing that happened, like
 * `hired/<offer id>`. A person hears of each event once, so telling them again does nothing. The
 * name holds ids only, never a person's details.
 */
export async function notify(tx: Prisma.TransactionClient, { line, ...news }: News): Promise<void> {
  const [saved] = await tx.notification.createManyAndReturn({
    data: [{ ...news, newestLine: line }],
    skipDuplicates: true,
    select: { id: true, createdAt: true },
  });
  if (saved) await schedule(tx, { kind: "send_push", key: saved.id, runAt: saved.createdAt });
}

/** Without a push service, the notification still waits in the app and nothing is sent. */
export function notifyJobs(db: PrismaClient, push?: Services["push"]) {
  return {
    send_push: {
      run: async (id) => {
        const unread = await db.notification.findUnique({ where: { id, readAt: null } });
        if (unread) await push?.send(unread.accountId, pushText);
      },
    },
  } satisfies Record<string, JobKind>;
}
