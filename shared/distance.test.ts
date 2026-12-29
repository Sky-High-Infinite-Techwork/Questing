// Checks the distance, and what a location reading can and can't prove.
import assert from "node:assert/strict";
import { test } from "node:test";

import { checkOnSite, isClearReading, metersBetween } from "./distance.ts";

const job = { latitude: 42.725, longitude: -110.932 };
const tappedAt = new Date("2027-01-04T19:00:00Z");
const metersPerDegree = 111_194.93;

function readingAt(metersNorth: number, changes: object = {}) {
  return {
    latitude: job.latitude + metersNorth / metersPerDegree,
    longitude: job.longitude,
    accuracyMeters: 10,
    readAt: "2027-01-04T19:00:00Z",
    ...changes,
  };
}

function assertClose(actual: number, expected: number, within: number) {
  assert.ok(Math.abs(actual - expected) <= within, `${String(actual)}, not ${String(expected)}`);
}

test("the distance is right north, east and far away", () => {
  assert.equal(metersBetween(job, job), 0);
  const equator = { latitude: 0, longitude: 0 };
  assertClose(metersBetween(equator, { latitude: 1, longitude: 0 }), metersPerDegree, 1);
  assertClose(metersBetween(equator, { latitude: 0, longitude: 1 }), metersPerDegree, 1);
  // Lines of longitude are half as far apart at 60 degrees.
  const north = { latitude: 60, longitude: 0 };
  assertClose(metersBetween(north, { ...north, longitude: 0.01 }), metersPerDegree / 200, 0.1);
  const paris = { latitude: 48.8566, longitude: 2.3522 };
  const london = { latitude: 51.5074, longitude: -0.1278 };
  assertClose(metersBetween(paris, london), 343_600, 500);
  assert.equal(metersBetween(paris, london), metersBetween(london, paris));
});

test("the distance works across the date line and to the other side of the earth", () => {
  const west = { latitude: 0, longitude: 179.9995 };
  assertClose(metersBetween(west, { latitude: 0, longitude: -179.9995 }), 111.2, 0.1);
  const here = { latitude: 84.0176, longitude: 146.9809 };
  const opposite = { latitude: -84.0176, longitude: 146.9809 - 180 };
  assertClose(metersBetween(here, opposite), 20_015_087, 1);
});

test("on site is up to 150 meters from the job", () => {
  assert.equal(checkOnSite(job, readingAt(0), tappedAt), "on_site");
  assert.equal(checkOnSite(job, readingAt(149.9), tappedAt), "on_site");
  assert.equal(checkOnSite(job, readingAt(150.1), tappedAt), "not_on_site");
  assert.equal(checkOnSite(job, readingAt(-5000), tappedAt), "not_on_site");
});

test("exactly 150 meters is still on site", () => {
  const equator = { latitude: 0, longitude: 0 };
  // Found by trying points until the sum came out at 150 with nothing after it.
  const edge = { latitude: 0.0000025493259011712444, longitude: 0.00134898 };
  assert.equal(metersBetween(equator, edge), 150);
  assert.equal(checkOnSite(equator, readingAt(0, edge), tappedAt), "on_site");
});

test("no reading, or an unclear one, proves nothing wherever it is", () => {
  assert.equal(checkOnSite(job, undefined, tappedAt), "location_unclear");
  for (const metersNorth of [0, 5000]) {
    const rough = readingAt(metersNorth, { accuracyMeters: 100.1 });
    assert.equal(checkOnSite(job, rough, tappedAt), "location_unclear");
  }
});

test("a reading is clear up to 100 meters, but not when the phone can't say how exact it is", () => {
  const isClear = (accuracyMeters: number) =>
    isClearReading(readingAt(0, { accuracyMeters }), tappedAt);
  assert.equal(isClear(0.5), true);
  assert.equal(isClear(100), true);
  assert.equal(isClear(100.1), false);
  assert.equal(isClear(0), false);
});

test("a reading is clear up to 2 minutes before or after the tap", () => {
  const isClear = (readAt: string) => isClearReading(readingAt(0, { readAt }), tappedAt);
  assert.equal(isClear("2027-01-04T18:58:00Z"), true);
  assert.equal(isClear("2027-01-04T18:57:59.999Z"), false);
  assert.equal(isClear("2027-01-04T19:02:00Z"), true);
  assert.equal(isClear("2027-01-04T19:02:00.001Z"), false);
});
