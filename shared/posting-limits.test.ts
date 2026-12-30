// Checks the numbers a post is held to, just inside and just outside each one.
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  claimRanges,
  extraWorkLimits,
  isWholeDollarsWithin,
  jobHours,
  jobMonthsAhead,
  jobTimeZone,
  payLimits,
} from "./posting-limits.ts";

const ranges = {
  "a job": { limits: payLimits.job, least: 1000 },
  "an hour": { limits: payLimits.hour, least: 800 },
  "extra work": { limits: extraWorkLimits, least: 500 },
};

for (const [name, { limits, least }] of Object.entries(ranges)) {
  test(`pay for ${name} is whole dollars from ${String(least)} cents up to $99,999`, () => {
    for (const cents of [least, least + 100, 9_999_900]) {
      assert.equal(isWholeDollarsWithin(cents, limits), true, String(cents));
    }
    for (const cents of [0, least - 100, least - 1, least + 50, 9_999_950, 10_000_000]) {
      assert.equal(isWholeDollarsWithin(cents, limits), false, String(cents));
    }
  });
}

test("the clock, the hours, the days ahead and the claim ranges are the ones in the design", () => {
  assert.equal(jobTimeZone, "America/Denver");
  assert.deepEqual(jobHours, { earliestStart: 5, latestEnd: 23, leastMinutes: 30 });
  assert.equal(jobMonthsAhead, 1);
  assert.deepEqual(claimRanges, [5, 10, 15, 20, 25, 30]);
});
