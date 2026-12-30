// The limits on what a poster can ask for. The form offers only these, and the server refuses anything else.
import type { PayUnit } from "./choices.ts";

/** Where every job is, so a job's hours and days are read on this clock, not the phone's or the server's. */
export const jobTimeZone = "America/Denver";

/** A job starts and ends on one day, inside these hours of the 24-hour clock. */
export const jobHours = { earliestStart: 5, latestEnd: 23, leastMinutes: 30 } as const;

/** A job starts by the last day of the month this many months ahead. */
export const jobMonthsAhead = 1;

/** How close a worker must be to claim a first come job, in minutes of travel. */
export const claimRanges = [5, 10, 15, 20, 25, 30] as const;

const mostCents = 99_999_00;

/** The least and most a job can pay, in cents. */
export const payLimits = {
  job: { least: 10_00, most: mostCents },
  hour: { least: 8_00, most: mostCents },
} as const satisfies Record<PayUnit, CentsRange>;

/** The least and most that extra work can add to a paid job, in cents. */
export const extraWorkLimits = { least: 5_00, most: mostCents } as const satisfies CentsRange;

interface CentsRange {
  least: number;
  most: number;
}

/** Pay is set in whole dollars, so part of a dollar is outside every range. */
export function isWholeDollarsWithin(cents: number, { least, most }: CentsRange): boolean {
  return cents % 100 === 0 && cents >= least && cents <= most;
}
