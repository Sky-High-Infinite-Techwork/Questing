// How many calls to the outside service one person may cause in an hour. A place is taken before the
// call and not counted after it, so that requests sent together can't all pass on the same count.
import { inTransaction } from "../actions/repeat/request.ts";
import type { ContentCheckSetup, Deadline } from "./service.ts";

/** An outage uses none of them. */
export const mostChecksAnHour = 120;

const hour = 60 * 60_000;

/** Room for one call. */
export interface Place {
  readonly id: string;
  isUsed: boolean;
}

/**
 * Runs work that makes at most `count` calls. `takePlace` gives null when they don't all fit in the
 * hour any more. The places come out of the database once, when the first one is asked for. The ones
 * that weren't used go back at the end.
 */
export async function withPlaces<Result>(
  setup: ContentCheckSetup,
  {
    accountId,
    count,
    deadline,
  }: { readonly accountId: string; readonly count: number; readonly deadline: Deadline },
  work: (takePlace: () => Promise<Place | null>) => Promise<Result>,
): Promise<Result> {
  let taking: Promise<Place[]> | undefined;
  let next = 0;
  try {
    return await work(async () => {
      // After this moment nobody would give them back.
      deadline.mustBeOpen();
      taking ??= takeAll(setup, accountId, count);
      const places = await taking;
      const place = places[next];
      next += 1;
      return place ?? null;
    });
  } finally {
    // The person's answer doesn't wait for a slow database here. It still happens.
    if (taking) await deadline.within(giveBack(setup, taking)).catch(() => undefined);
  }
}

/** All of them or none. */
function takeAll(
  { db, clock }: ContentCheckSetup,
  accountId: string,
  count: number,
): Promise<Place[]> {
  return inTransaction(db, async (tx) => {
    // One at a time for each person. It ends with this short transaction, never during a call.
    const key = `moderation calls of ${accountId}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
    const calledAt = clock();
    const anHourAgo = new Date(calledAt.getTime() - hour);
    const made = await tx.moderationCall.count({
      where: { accountId, answered: true, calledAt: { gt: anHourAgo } },
    });
    if (made + count > mostChecksAnHour) return [];
    // It counts from now on. Only a call that is known to have failed stops counting.
    const rows = await tx.moderationCall.createManyAndReturn({
      data: Array.from({ length: count }, () => ({ accountId, calledAt, answered: true })),
      select: { id: true },
    });
    return rows.map(({ id }) => ({ id, isUsed: false }));
  });
}

/** If this fails, the places stay taken for the hour. So the limit is never passed. */
async function giveBack({ db }: ContentCheckSetup, taking: Promise<Place[]>): Promise<void> {
  const unused = (await taking).filter(({ isUsed }) => !isUsed).map(({ id }) => id);
  if (unused.length > 0) await db.moderationCall.deleteMany({ where: { id: { in: unused } } });
}
