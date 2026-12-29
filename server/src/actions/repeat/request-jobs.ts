// The timed jobs that look after saved requests. They finish what a phone never came back for, warn
// about any that stay unfinished, and delete the old ones.
import { type ActionRequest, Prisma, type PrismaClient } from "../../../prisma/generated/client.ts";
import type { JobKind } from "../../jobs/run-jobs.ts";
import { checkResult } from "../answer.ts";
import { describeSafely } from "../describe-safely.ts";
import type { RegisteredActions } from "../handlers.ts";
import { runOutside } from "./run-outside.ts";

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;

/** The phone asks again by itself, so it gets this long before the server steps in. */
const phoneHasMs = 5 * minute;

/** Each run takes the ones that waited longest. The rest get their turn a minute later. */
const mostPerRun = 20;

const tooLongMs = hour;

/** Long after the last time a phone would send the same request again. */
const keptMs = 90 * day;

/** Only a write that calls an outside service can be left without an answer. */
const unfinished = { action: { not: null }, answer: { equals: Prisma.DbNull } };

interface RequestJobs {
  readonly db: PrismaClient;
  /** Every action the server answers. Holds made by one that is missing here are never finished. */
  readonly actions: RegisteredActions;
  readonly clock: () => Date;
}

export function requestJobs({ db, actions, clock }: RequestJobs) {
  const ago = (ms: number) => new Date(clock().getTime() - ms);

  return {
    finish_requests: {
      every: minute,
      run: async () => {
        const left = await db.actionRequest.findMany({
          where: { ...unfinished, leaseUntil: { lte: ago(phoneHasMs) } },
          orderBy: { leaseUntil: "asc" },
          take: mostPerRun,
        });
        for (const row of left) {
          try {
            await finish(row);
          } catch (error) {
            console.error(`Could not finish request ${row.requestId}: ${describeSafely(error)}`);
            await moveBack(row);
          }
        }
      },
    },
    report_unfinished_requests: {
      every: hour,
      run: async () => {
        const stuck = await db.actionRequest.findMany({
          where: { ...unfinished, createdAt: { lte: ago(tooLongMs) } },
          orderBy: { createdAt: "asc" },
          take: 100,
        });
        for (const { action, requestId, createdAt } of stuck) {
          const since = createdAt.toISOString();
          console.error(`ALARM: ${String(action)} ${requestId} is unfinished since ${since}`);
        }
      },
    },
    delete_old_requests: {
      every: day,
      run: async () => {
        await db.actionRequest.deleteMany({
          where: { createdAt: { lte: ago(keptMs) }, answer: { not: Prisma.DbNull } },
        });
      },
    },
  } satisfies Record<string, JobKind>;

  /** Goes on the way a repeat from the phone would. */
  async function finish(row: ActionRequest) {
    const name = row.action ?? "";
    const action = Object.hasOwn(actions, name) ? actions[name] : undefined;
    if (action?.handler.kind !== "write_outside") {
      throw new Error("No action here can finish it");
    }
    const { contract, handler } = action;
    const { sent } = row.input as { sent: unknown };
    await runOutside(db, {
      name,
      handler,
      person: { accountId: row.accountId },
      sent,
      input: contract.input.parse(sent),
      requestId: row.requestId,
      happenedAt: row.happenedAt ?? row.createdAt,
      arrivedAt: row.createdAt,
      checkResult: (result) => checkResult(contract, result),
      clock,
    });
  }

  /** So one that always fails can't keep the others from their turn. */
  async function moveBack({ accountId, requestId, leaseUntil }: ActionRequest) {
    await db.actionRequest.updateMany({
      where: { accountId, requestId, leaseUntil },
      data: { leaseUntil: clock() },
    });
  }
}
