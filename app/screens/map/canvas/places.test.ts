import { onScreen } from "./places";

const afton = { lat: 42.725, lng: -110.932 };
const size = { width: 400, height: 800 };

test("the middle of the map is the middle of the screen", () => {
  expect(onScreen(afton, { ...afton, zoom: 13 }, size)).toEqual({ x: 200, y: 400 });
});

test("east is right, south is down, and one more zoom is twice as far", () => {
  const spot = { lat: afton.lat - 0.01, lng: afton.lng + 0.01 };
  const near = onScreen(spot, { ...afton, zoom: 13 }, size);
  const far = onScreen(spot, { ...afton, zoom: 14 }, size);
  // At zoom 13 a degree is 512 * 2 ** 13 / 360 points wide, and taller than that this far north.
  expect(near.x - 200).toBeCloseTo((0.01 * 512 * 2 ** 13) / 360, 5);
  expect((near.y - 400) / (near.x - 200)).toBeCloseTo(1 / Math.cos((42.72 * Math.PI) / 180), 3);
  expect(far.x - 200).toBeCloseTo(2 * (near.x - 200), 5);
  expect(far.y - 400).toBeCloseTo(2 * (near.y - 400), 5);
});
