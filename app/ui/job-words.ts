// How a job's day, times, length and pay are written, the same on every list and screen.
// Days and times are always the job's own, in Mountain Time, whatever zone the phone is set to.

/** The whole launch area is in this zone. The phone knows when its clocks change. */
const jobClock = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Denver",
  hourCycle: "h23",
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
});

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** What a clock and a calendar on the wall at the job show. */
interface WallTime {
  /** Whole days since 1970, so two days can be compared. */
  day: number;
  hour: number;
  minute: number;
}

function wallTime(moment: Date): WallTime {
  const parts = jobClock.formatToParts(moment);
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value);
  return {
    day: Date.UTC(read("year"), read("month") - 1, read("day")) / DAY,
    hour: read("hour"),
    minute: read("minute"),
  };
}

/** "Today", "Tomorrow", "Sat", or "Sat, Jan 9" once a weekday could mean the wrong week. */
export function dayWords(startsAt: string, now: Date): string {
  const { day } = wallTime(new Date(startsAt));
  const away = day - wallTime(now).day;
  if (away === 0) return "Today";
  if (away === 1) return "Tomorrow";
  const date = new Date(day * DAY);
  const weekday = WEEKDAYS[date.getUTCDay()] ?? "";
  if (away > 1 && away < 7) return weekday;
  return `${weekday}, ${MONTHS[date.getUTCMonth()] ?? ""} ${String(date.getUTCDate())}`;
}

/** "Today 4–10 PM", or "Sat · 8 AM–3 PM". */
export function whenWords(startsAt: string, endsAt: string, now: Date): string {
  const day = dayWords(startsAt, now);
  const gap = day === "Today" || day === "Tomorrow" ? " " : " · ";
  const start = clockWords(startsAt);
  const end = clockWords(endsAt);
  const first = start.half === end.half ? start.time : `${start.time} ${start.half}`;
  return `${day}${gap}${first}–${end.time} ${end.half}`;
}

/** "4" or "4:30", and its half of the day. */
function clockWords(moment: string): { time: string; half: "AM" | "PM" } {
  const { hour, minute } = wallTime(new Date(moment));
  const minutes = minute === 0 ? "" : `:${String(minute).padStart(2, "0")}`;
  return { time: `${String(hour % 12 || 12)}${minutes}`, half: hour < 12 ? "AM" : "PM" };
}

/** "30 min", "1 hr", "2 hrs" or "1 hr 30 min". */
export function lengthWords(startsAt: string, endsAt: string): string {
  const total = Math.round((Date.parse(endsAt) - Date.parse(startsAt)) / MINUTE);
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  const words = [];
  if (hours > 0) words.push(`${String(hours)} ${hours === 1 ? "hr" : "hrs"}`);
  if (minutes > 0 || hours === 0) words.push(`${String(minutes)} min`);
  return words.join(" ");
}

/** "$120", "$1,250" or "$17.50". */
export function dollars(cents: number): string {
  const whole = String(Math.floor(cents / 100)).replace(/\B(?=(\d{3})+$)/g, ",");
  const rest = cents % 100;
  return rest === 0 ? `$${whole}` : `$${whole}.${String(rest).padStart(2, "0")}`;
}

/** "$120" for the job or "$35/hr", short enough for a list. Null for a help request. */
export function payWords(pay: { cents: number; unit: "job" | "hour" } | null): string | null {
  return pay && `${dollars(pay.cents)}${pay.unit === "hour" ? "/hr" : ""}`;
}
