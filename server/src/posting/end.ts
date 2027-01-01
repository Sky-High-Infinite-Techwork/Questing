// The one way a post with nobody booked ends: by itself once its time is up, with its poster's
// account, or because the poster canceled it.
import type { EndedBecause } from "@questing/shared/choices";

import type { Prisma, PrismaClient, Quest } from "../../prisma/generated/client.ts";
import { describeSafely } from "../actions/describe-safely.ts";
import { inTransaction } from "../actions/repeat/request.ts";
import type { JobKind } from "../jobs/run-jobs.ts";
import { notify } from "../notify/notify.ts";
import { tellOfferers } from "./edit.ts";

const minute = 60_000;

/** Each run takes the oldest. The rest get their turn in the next one. */
const mostPerRun = 200;

const nobodyBooked = {
  status: { in: ["open", "private"] },
  hiredWorkerId: null,
} satisfies Prisma.QuestWhereInput;

/** By itself, for a reason. Or by hand, by the person who canceled it. */
type How = { readonly because: EndedBecause } | { readonly canceledById: string };

/** What another section does when a post ends, in the same transaction. */
type Step = (tx: Prisma.TransactionClient, questId: string) => Promise<void>;

interface Setup {
  readonly db: PrismaClient;
  readonly clock: () => Date;
  /** Hiring closes the waiting offers and lets go of a card hold. */
  readonly endHiring: Step;
  /** Search updates everyone who saved the quest. */
  readonly savedAfterChange: Step;
}

export function createPostEndings({ db, clock, endHiring, savedAfterChange }: Setup) {
  const jobs = {
    end_old_posts: { every: 10 * minute, run: endOld },
  } satisfies Record<string, JobKind>;
  return { endPost, endOpenPosts, jobs };

  /**
   * False when it is already over or someone is booked, and then nothing changes. The caller locks
   * the quest and reads it after that, so it can't be booked or edited at the same moment.
   */
  async function endPost(
    tx: Prisma.TransactionClient,
    quest: Pick<Quest, "id" | "posterId" | "title" | "status" | "hiredWorkerId">,
    how: How,
  ): Promise<boolean> {
    const { id, posterId, title } = quest;
    const isWaiting = quest.status === "open" || quest.status === "private";
    if (!isWaiting || quest.hiredWorkerId !== null) return false;
    const ended = "because" in how ? { endedBecause: how.because } : how;
    await tx.quest.update({
      where: { id },
      data: { status: "canceled", canceledAt: clock(), ...ended },
    });
    // Before hiring's step, because that closes the offers and then nobody has one waiting.
    await tellOfferers(tx, quest, {
      kind: "quest_ended",
      line: `“${title}” is no longer up. Nobody was booked.`,
      eventKey: `quest_ended/${id}`,
    });
    await endHiring(tx, id);
    await savedAfterChange(tx, id);
    const line = "because" in how && posterLine(title, how.because);
    if (line) {
      const eventKey = `quest_expired/${id}`;
      await notify(tx, { accountId: posterId, questId: id, kind: "quest_expired", line, eventKey });
    }
    return true;
  }

  /** Ends all of one person's posts that have nobody booked. The caller holds their account's lock. */
  async function endOpenPosts(
    tx: Prisma.TransactionClient,
    posterId: string,
    because: EndedBecause,
  ): Promise<void> {
    // Always in the same order, so two of these can't wait on each other.
    await tx.$queryRaw`
      SELECT 1 FROM "Quest"
      WHERE "posterId" = ${posterId}::uuid AND "status" IN ('open', 'private')
        AND "hiredWorkerId" IS NULL
      ORDER BY "id" FOR UPDATE`;
    const quests = await tx.quest.findMany({
      where: { posterId, ...nobodyBooked },
      orderBy: { id: "asc" },
    });
    for (const quest of quests) await endPost(tx, quest, { because });
  }

  async function endOld(): Promise<void> {
    const now = clock();
    const old = await db.quest.findMany({
      where: { ...nobodyBooked, expiresAt: { lte: now }, endsAt: { lte: now } },
      orderBy: [{ expiresAt: "asc" }, { id: "asc" }],
      take: mostPerRun,
      select: { id: true },
    });
    for (const { id } of old) {
      try {
        await inTransaction(db, (tx) => endIfOld(tx, id, now));
      } catch (error) {
        console.error(`Could not end quest ${id}: ${describeSafely(error)}`);
      }
    }
  }

  async function endIfOld(tx: Prisma.TransactionClient, id: string, now: Date): Promise<void> {
    await tx.$queryRaw`SELECT 1 FROM "Quest" WHERE "id" = ${id}::uuid FOR UPDATE`;
    // Read again, because an edit may have moved the day while this waited.
    const quest = await tx.quest.findUnique({
      where: { id, expiresAt: { lte: now }, endsAt: { lte: now } },
    });
    if (!quest) return;
    await endPost(tx, quest, {
      because: quest.endsAt > quest.expiresAt ? "job_passed" : "expired",
    });
  }
}

/** Nothing for a closed account, because its owner already knows. */
function posterLine(title: string, because: EndedBecause): string | undefined {
  switch (because) {
    case "expired":
      return `“${title}” was up for 30 days and nobody was booked. You can post it again.`;
    case "job_passed":
      return `The day for “${title}” passed and nobody was booked. You can post it again.`;
    case "account_closed":
      return undefined;
  }
}
