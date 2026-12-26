import { skyAt } from "./sun";

const at = (moment: string) => skyAt(new Date(moment));
const minutesApart = (one: Date, other: string) =>
  Math.abs(one.getTime() - new Date(other).getTime()) / 60_000;

test.each([
  // From the full sunrise equation, which also counts the uneven speed of Earth's orbit. Ours leaves it out.
  ["the longest day", "2027-06-21", "05:46:00-06:00", "21:06:00-06:00"],
  ["the shortest day", "2027-12-21", "07:51:00-07:00", "16:53:00-07:00"],
  ["a day in spring", "2027-03-20", "07:28:00-06:00", "19:36:00-06:00"],
])("on %s the sun rises and sets within 20 minutes of the real time", (_, day, rise, set) => {
  const { sunrise, sunset } = at(`${day}T19:30:00Z`);
  expect(minutesApart(sunrise, `${day}T${rise}`)).toBeLessThan(20);
  expect(minutesApart(sunset, `${day}T${set}`)).toBeLessThan(20);
});

test("the sun comes up on the left, stands highest in the middle and goes down on the right", () => {
  const morning = at("2027-06-21T08:00:00-06:00").sun;
  const noon = at("2027-06-21T13:24:00-06:00").sun;
  const evening = at("2027-06-21T19:00:00-06:00").sun;
  expect(morning.side).toBeLessThan(-40);
  expect(Math.abs(noon.side)).toBeLessThan(3);
  expect(evening.side).toBeGreaterThan(40);
  expect(noon.climb).toBeCloseTo(1, 2);
  expect(noon.climb).toBeGreaterThan(Math.max(morning.climb, evening.climb));
});

test("the sun's arc is higher and wider in summer than in winter", () => {
  const [summer, winter] = [at("2027-06-21T21:00:00Z").sun, at("2027-12-21T21:00:00Z").sun];
  expect(summer.top).toBeCloseTo(70.7, 0);
  expect(winter.top).toBeCloseTo(23.9, 0);
  const sunriseSide = (day: string) => Math.abs(skyAt(at(day).sunrise).sun.side);
  expect(sunriseSide("2027-06-21T19:00:00Z")).toBeGreaterThan(
    sunriseSide("2027-12-21T19:00:00Z") + 40,
  );
});

test("the moon is up only while the sun is down, and rides highest in winter", () => {
  const winterNight = at("2027-12-22T00:24:00-07:00");
  const summerNight = at("2027-06-21T01:24:00-06:00");
  expect(winterNight.sun.climb).toBeLessThan(0);
  expect(winterNight.moon.climb).toBeCloseTo(1, 2);
  expect(winterNight.moon.top).toBeGreaterThan(summerNight.moon.top + 40);
  expect(at("2027-06-21T13:24:00-06:00").moon.climb).toBeLessThan(0);
});

test("nothing jumps from one minute to the next, all year", () => {
  for (let day = 0; day < 365; day += 7) {
    let before = skyAt(new Date(Date.UTC(2027, 0, 1 + day)));
    for (let minute = 1; minute <= 1440; minute += 1) {
      const now = skyAt(new Date(Date.UTC(2027, 0, 1 + day, 0, minute)));
      expect(Math.abs(now.sunHeight - before.sunHeight)).toBeLessThan(0.4);
      // The sun and moon may move back to the other side of the sky only while they are down.
      if (now.sun.climb > 0) expect(Math.abs(now.sun.side - before.sun.side)).toBeLessThan(1);
      if (now.moon.climb > 0) expect(Math.abs(now.moon.side - before.moon.side)).toBeLessThan(1);
      before = now;
    }
  }
});
