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
