import { dayWords, dollars, lengthWords, payWords, whenWords } from "./job-words";

/** Tuesday, December 29, 2026, 4:05 PM at the job. */
const now = new Date("2026-12-29T16:05:00-07:00");

test.each([
  ["2026-12-29T05:00:00-07:00", "Today"],
  // Already December 30 in London, and still today at the job.
  ["2026-12-29T22:30:00-07:00", "Today"],
  ["2026-12-30T05:00:00-07:00", "Tomorrow"],
  ["2026-12-31T08:00:00-07:00", "Thu"],
  ["2027-01-04T22:00:00-07:00", "Mon"],
  // A week away, "Tue" could mean today.
  ["2027-01-05T05:00:00-07:00", "Tue, Jan 5"],
  ["2027-01-31T08:00:00-07:00", "Sun, Jan 31"],
  ["2026-12-28T08:00:00-07:00", "Mon, Dec 28"],
])("names the day of %s", (startsAt, words) => {
  expect(dayWords(startsAt, now)).toBe(words);
});

test("the day changes at midnight at the job", () => {
  const startsAt = "2026-12-30T08:00:00-07:00";
  expect(dayWords(startsAt, new Date("2026-12-29T23:59:59-07:00"))).toBe("Tomorrow");
  expect(dayWords(startsAt, new Date("2026-12-30T00:00:00-07:00"))).toBe("Today");
});

test.each([
  ["2026-12-29T16:00:00-07:00", "2026-12-29T22:00:00-07:00", "Today 4–10 PM"],
  ["2026-12-30T08:30:00-07:00", "2026-12-30T09:00:00-07:00", "Tomorrow 8:30–9 AM"],
  ["2027-01-02T08:00:00-07:00", "2027-01-02T15:05:00-07:00", "Sat · 8 AM–3:05 PM"],
  ["2027-01-09T11:00:00-07:00", "2027-01-09T12:00:00-07:00", "Sat, Jan 9 · 11 AM–12 PM"],
])("says when from %s to %s", (startsAt, endsAt, words) => {
  expect(whenWords(startsAt, endsAt, now)).toBe(words);
});

test.each([
  // Clocks go forward on Sunday, March 14, 2027, and back on Sunday, November 7.
  ["2027-03-13T12:00:00-07:00", "2027-03-14T14:00:00Z", "2027-03-14T16:00:00Z"],
  ["2027-11-06T12:00:00-06:00", "2027-11-07T15:00:00Z", "2027-11-07T17:00:00Z"],
])("keeps the job's times when the clocks change after %s", (today, startsAt, endsAt) => {
  expect(whenWords(startsAt, endsAt, new Date(today))).toBe("Tomorrow 8–10 AM");
  expect(lengthWords(startsAt, endsAt)).toBe("2 hrs");
});

test.each([
  [30, "30 min"],
  [60, "1 hr"],
  [90, "1 hr 30 min"],
  [120, "2 hrs"],
  [18 * 60, "18 hrs"],
])("says how long %i minutes is", (minutes, words) => {
  const startsAt = "2026-12-29T12:00:00Z";
  const endsAt = new Date(Date.parse(startsAt) + minutes * 60_000).toISOString();
  expect(lengthWords(startsAt, endsAt)).toBe(words);
});

test("writes pay", () => {
  expect(dollars(4500)).toBe("$45");
  expect(dollars(1705)).toBe("$17.05");
  expect(dollars(123456700)).toBe("$1,234,567");
  expect(payWords({ cents: 12000, unit: "job" })).toBe("$120");
  expect(payWords({ cents: 3550, unit: "hour" })).toBe("$35.50/hr");
  expect(payWords(null)).toBeNull();
});
