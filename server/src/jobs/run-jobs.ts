// Runs the jobs that are due. Any number of servers can do this at once, and none takes another's job.
import { randomUUID } from "node:crypto";

import { type Job, Prisma, type PrismaClient } from "../../prisma/generated/client.ts";
import { describeSafely } from "../actions/describe-safely.ts";

const minute = 60_000;

/** A job that isn't done by then may be started again by another run. */
const leaseMs = 5 * minute;

/** How long to wait after each failure. After the last one, the job is stuck. */
const retryAfterMs = [1, 5, 30, 120, 720].map((minutes) => minutes * minute);
const mostAttempts = retryAfterMs.length + 1;

/** One slow job must not hold up the rest. */
const atOnce = 5;

/** The next call comes a minute after this one, so this one stops taking jobs before that. */
const takingMs = 50_000;

export interface JobKind {
  /**
   * Does the work. Throw to try again later. It can run twice, or after the reason for it is gone.
   * So it first checks that it still should run, and doing it twice must do no harm.
   */
  run(key: string): Promise<void>;
  /** Makes it run again and again, this many milliseconds apart. It then needs no scheduling. */
  readonly every?: number;
}

/** Every kind of job the server knows, by its name. */
type JobKinds = Readonly<Record<string, JobKind>>;

export interface JobSetup {
  readonly db: PrismaClient;
  readonly kinds: JobKinds;
  readonly clock: () => Date;
}

/** Runs until nothing is due, or until the next call is about to come. */
export async function runJobs({ db, kinds, clock }: JobSetup): Promise<void> {
  const stopAt = clock().getTime() + takingMs;
  const repeating = Object.keys(kinds).filter((kind) => kinds[kind]?.every !== undefined);
  await db.job.createMany({
    data: repeating.map((kind) => ({ kind, key: "", runAt: clock() })),
    skipDuplicates: true,
  });
  await stopCrashing();
  await Promise.all(Array.from({ length: atOnce }, work));

  async function work() {
    while (clock().getTime() < stopAt) {
      const job = await take();
      if (!job) return;
      await runOne(job);
    }
  }

  /** A job that crashes the server never gets to fail, so its last try ends here. */
  async function stopCrashing() {
    const stopped = await db.job.updateManyAndReturn({
      where: {
        kind: { notIn: repeating },
        attempts: { gte: mostAttempts },
        leaseUntil: { lte: clock() },
      },
      data: { ...free, stuckAt: clock() },
    });
    stopped.forEach(logStuck);
  }

  async function take(): Promise<Job | undefined> {
    const now = clock();
    const until = new Date(now.getTime() + leaseMs);
    const [job] = await db.$queryRaw<Job[]>`
      UPDATE "Job"
      SET "leaseId" = ${randomUUID()}::uuid,
        "leaseUntil" = ${until}::timestamptz,
        "attempts" = "attempts" + 1,
        "scheduledAgain" = false
      WHERE "id" = (
        SELECT "id" FROM "Job"
        WHERE "runAt" <= ${now}::timestamptz
          AND "stuckAt" IS NULL
          AND ("leaseUntil" IS NULL OR "leaseUntil" <= ${now}::timestamptz)
          AND ("attempts" < ${mostAttempts} OR "kind" IN (${Prisma.join(["", ...repeating])}))
          AND "kind" IN (${Prisma.join(["", ...Object.keys(kinds)])})
        ORDER BY "runAt"
        LIMIT 1
        FOR UPDATE SKIP LOCKED
      )
      RETURNING *`;
    return job;
  }

  async function runOne(job: Job) {
    const kind = kinds[job.kind];
    if (!kind) throw new Error("Took a job of an unknown kind");
    let failed = false;
    try {
      await kind.run(job.key);
    } catch (error) {
      failed = true;
      console.error(`Job ${job.kind} ${job.id} failed: ${describeSafely(error)}`);
    }

    const waitMs = kind.every ?? (failed ? retryAfterMs[job.attempts - 1] : undefined);
    const isDone = !failed && waitMs === undefined;
    const next =
      waitMs === undefined ? { stuckAt: clock() } : { runAt: new Date(clock().getTime() + waitMs) };
    // Finds nothing when it was unscheduled, or when it took so long that another run has it.
    const mine = { id: job.id, leaseId: job.leaseId };
    const where = { ...mine, scheduledAgain: false };
    const { count } = await (isDone
      ? db.job.deleteMany({ where })
      : db.job.updateMany({ where, data: { ...free, ...next } }));
    if (count === 1 && "stuckAt" in next && !isDone) logStuck(job);
    // It was scheduled again while it ran, so it keeps its new time.
    if (count === 0) await db.job.updateMany({ where: mine, data: free });
  }
}

const free = { leaseId: null, leaseUntil: null };

function logStuck({ kind, id }: Job) {
  console.error(`Job ${kind} ${id} is stuck and won't be tried again`);
}
