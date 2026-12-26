import { LOOKS_IN_A_YEAR, lookAt, seasonOf } from "./seasons";

test.each([
  [1, 1, 0],
  [1, 15, 0],
  [1, 16, 1],
  [2, 29, 3],
  [6, 30, 11],
  [7, 1, 12],
  [12, 31, 23],
])("month %i, day %i shows look %i", (month, day, look) => {
  expect(lookAt(new Date(2028, month - 1, day))).toBe(look);
});

test("every look of the year differs from the one before it", () => {
  for (let look = 0; look < LOOKS_IN_A_YEAR; look += 1) {
    const before = (look + LOOKS_IN_A_YEAR - 1) % LOOKS_IN_A_YEAR;
    expect(seasonOf(look)).not.toEqual(seasonOf(before));
  }
});

test("the valley is white in January, in flower in June and gold in late September", () => {
  const [january, june, fall] = [seasonOf(0), seasonOf(11), seasonOf(17)];
  expect(january.valleySnow).toBe(1);
  expect(january.blueFlowers).toBe(0);
  expect(june.valleySnow).toBe(0);
  expect(june.blueFlowers).toBe(1);
  expect(fall.aspen).toBe("#EBB53C");
  expect(fall.fallingLeaves).toBeGreaterThan(0.5);
});

test("a look outside the year is refused", () => {
  expect(() => seasonOf(24)).toThrow("no look 24");
});
