// Compare the public distance and on-site checks with independently constructed locations.
import assert from "node:assert/strict";
import { test } from "node:test";

import { checkOnSite, isClearReading, metersBetween } from "./distance.ts";

function generator(seed: number) {
  return () => {
    seed = (seed * 16_807) % 2_147_483_647;
    return seed / 2_147_483_647;
  };
}

type Point = Parameters<typeof metersBetween>[0];
const radius = 6_371_000;

function unitVector(point: Point) {
  const lat = (point.latitude * Math.PI) / 180;
  const lon = (point.longitude * Math.PI) / 180;
  return [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)] as const;
}

test("straight-line distance agrees with the arc between two unit vectors", () => {
  const random = generator(770);
  const point = () => ({ latitude: random() * 180 - 90, longitude: random() * 360 - 180 });
  for (let i = 0; i < 512; i++) {
    const from = point();
    const to = point();
    const [x, y, z] = unitVector(from);
    const [a, b, c] = unitVector(to);
    // The chord and the chord to the opposite point give the half-angle at Earth's centre.
    const halfAngle = Math.atan2(Math.hypot(x - a, y - b, z - c), Math.hypot(x + a, y + b, z + c));
    const actual = metersBetween(from, to);
    assert.ok(
      Math.abs(actual - 2 * radius * halfAngle) < 0.001,
      JSON.stringify({ from, to, actual }),
    );
    assert.equal(actual, metersBetween(to, from));
    assert.equal(metersBetween(from, from), 0);
  }
});

test("a reading must be clear at tap time before its distance can prove arrival", () => {
  const random = generator(771);
  const tappedAt = new Date("2027-01-04T19:00:00Z");
  for (let i = 0; i < 256; i++) {
    const job = { latitude: random() * 170 - 85, longitude: random() * 360 - 180 };
    const sign = i % 2 === 0 ? 1 : -1;
    // A step on a meridian has a known length without calling the distance function.
    for (const meters of [149.99, 150.01, random() * 300]) {
      const spot = {
        ...job,
        latitude: job.latitude + (((sign * meters) / radius) * 180) / Math.PI,
      };
      for (const accuracyMeters of [0, 100, 100.01, random() * 120]) {
        for (const gap of [0, 120_000, 120_001, Math.floor(random() * 180_000)]) {
          const readAt = new Date(tappedAt.getTime() + sign * gap).toISOString();
          const reading = { ...spot, accuracyMeters, readAt };
          const clear = accuracyMeters > 0 && accuracyMeters <= 100 && gap <= 120_000;
          const expected = !clear ? "location_unclear" : meters <= 150 ? "on_site" : "not_on_site";
          assert.equal(isClearReading(reading, tappedAt), clear, JSON.stringify(reading));
          assert.equal(
            checkOnSite(job, reading, tappedAt),
            expected,
            JSON.stringify({ job, reading }),
          );
        }
      }
    }
  }
});

// Start on the job's meridian. Rotate a unit vector toward the bearing by a known
// arc, then read off the destination. This does not use the distance under test.
function destination(job: Point, bearingDegrees: number, meters: number): Point {
  const degree = Math.PI / 180;
  const latitude = job.latitude * degree;
  const bearing = bearingDegrees * degree;
  const angle = meters / radius;
  const up = Math.cos(angle);
  const north = Math.sin(angle) * Math.cos(bearing);
  const east = Math.sin(angle) * Math.sin(bearing);
  const x = up * Math.cos(latitude) - north * Math.sin(latitude);
  const z = up * Math.sin(latitude) + north * Math.cos(latitude);
  const longitude = job.longitude + Math.atan2(east, x) / degree;
  return {
    latitude: Math.atan2(z, Math.hypot(x, east)) / degree,
    longitude: ((longitude + 540) % 360) - 180,
  };
}

test("the arrival limit applies in every direction, including east, west and diagonals", () => {
  const random = generator(772);
  const tappedAt = new Date("2027-01-04T19:00:00Z");
  for (let bearing = 0; bearing < 360; bearing++) {
    const job = { latitude: random() * 170 - 85, longitude: random() * 360 - 180 };
    for (const meters of [149.99, 150.01]) {
      const spot = destination(job, bearing, meters);
      const context = { job, spot, bearing, meters };
      assert.ok(Math.abs(metersBetween(job, spot) - meters) < 0.001, JSON.stringify(context));
      for (const accuracyMeters of [10, 100, 100.01]) {
        const reading = { ...spot, accuracyMeters, readAt: tappedAt.toISOString() };
        const expected =
          accuracyMeters > 100 ? "location_unclear" : meters <= 150 ? "on_site" : "not_on_site";
        assert.equal(
          checkOnSite(job, reading, tappedAt),
          expected,
          JSON.stringify({ ...context, accuracyMeters }),
        );
      }
    }
  }
});
