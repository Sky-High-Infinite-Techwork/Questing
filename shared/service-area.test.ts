// Checks which towns count as inside the service area.
import assert from "node:assert/strict";
import { test } from "node:test";

import { isInServiceArea, isServiceTown, serviceTowns } from "./service-area.ts";

test("every listed town is inside, and the list is in order with no repeats", () => {
  assert.equal(serviceTowns.every(isServiceTown), true);
  assert.deepEqual([...new Set(serviceTowns)].sort(), [...serviceTowns]);
});

test("towns elsewhere, and what the waitlist sends, are outside", () => {
  for (const town of ["Jackson", "Idaho Falls", "somewhere else", "afton", ""]) {
    assert.equal(isServiceTown(town), false, town);
  }
});

test("spots in the towns nearest each side of the county are inside the box", () => {
  const spots = {
    Alpine: { latitude: 43.163, longitude: -111.018 },
    Freedom: { latitude: 42.983, longitude: -111.043 },
    Opal: { latitude: 41.769, longitude: -110.325 },
    "La Barge": { latitude: 42.262, longitude: -110.195 },
  };
  for (const [town, spot] of Object.entries(spots)) {
    assert.equal(isInServiceArea(spot), true, town);
  }
});

test("a spot past any side of the box is outside, and a spot on the line is inside", () => {
  const middle = { latitude: 42.5, longitude: -110.5 };
  for (const latitude of [41.5, 43.4]) {
    assert.equal(isInServiceArea({ ...middle, latitude }), true, String(latitude));
  }
  for (const longitude of [-111.1, -109.9]) {
    assert.equal(isInServiceArea({ ...middle, longitude }), true, String(longitude));
  }
  for (const latitude of [41.49, 43.41]) {
    assert.equal(isInServiceArea({ ...middle, latitude }), false, String(latitude));
  }
  for (const longitude of [-111.11, -109.89]) {
    assert.equal(isInServiceArea({ ...middle, longitude }), false, String(longitude));
  }
});

test("a spot with its two numbers swapped is outside", () => {
  assert.equal(isInServiceArea({ latitude: -110.93, longitude: 42.73 }), false);
});
