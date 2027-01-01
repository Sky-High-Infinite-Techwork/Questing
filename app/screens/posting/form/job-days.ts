import { jobTimeZone } from "@questing/shared/posting-limits";

const localDay = new Intl.DateTimeFormat("en-US", {
  timeZone: jobTimeZone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

// UTC is just a grid for calendar arithmetic. Never add 24 hours to a job instant.
export function jobDays(now: Date) {
  const parts = localDay.formatToParts(now);
  const number = (name: string) => Number(parts.find((part) => part.type === name)?.value);
  const year = number("year");
  const month = number("month") - 1;
  const day = number("day");
  const date = (offset: number, n: number) => new Date(Date.UTC(year, month + offset, n));
  return {
    today: dayKey(date(0, day)),
    tomorrow: dayKey(date(0, day + 1)),
    monthDates(offset: number) {
      const count = date(offset + 1, 0).getUTCDate();
      return Array.from({ length: count }, (_, index) => date(offset, index + 1));
    },
  };
}

export function dayKey(date: Date) {
  return date.toISOString().slice(0, 10);
}

const jobClock = new Intl.DateTimeFormat("en-US", {
  timeZone: jobTimeZone,
  hourCycle: "h23",
  hour: "2-digit",
  minute: "2-digit",
});

// Noon UTC is 5 or 6 AM in Denver, after either clock change. All allowed job
// hours share that offset, even when the end falls on the next UTC date.
export function jobInstants({ day, start, end }: { day: string; start: number; end: number }) {
  const noon = Date.parse(day + "T12:00:00Z");
  const localMinutes = clockMinutes(new Date(noon));
  const instant = (minutes: number) =>
    new Date(noon + (minutes - localMinutes) * 60_000).toISOString();
  return { startsAt: instant(start), endsAt: instant(end) };
}

/** The other way around: the day and minutes the form shows for a saved quest. */
export function jobTimes({ startsAt, endsAt }: { startsAt: string; endsAt: string }) {
  const start = new Date(startsAt);
  return {
    day: jobDays(start).today,
    start: clockMinutes(start),
    end: clockMinutes(new Date(endsAt)),
  };
}

/** Minutes since midnight where the job is. */
export function clockMinutes(time: Date) {
  const parts = jobClock.formatToParts(time);
  const field = (name: string) => Number(parts.find((part) => part.type === name)?.value);
  return field("hour") * 60 + field("minute");
}

export const startPassedWords = "That start time has passed. Pick a new one.";

type Start = Pick<Parameters<typeof jobInstants>[0], "day" | "start" | "end">;

/** A quest that is up keeps its time, even once it has passed. Only a new time is checked. */
export function hasStartPassed(draft: Start, kept: Start | null) {
  if (kept && draft.day === kept.day && draft.start === kept.start) return false;
  return Date.parse(jobInstants(draft).startsAt) <= Date.now();
}
