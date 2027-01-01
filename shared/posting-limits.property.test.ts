// Check every whole-dollar amount and vary the fractional remainder independently of the limits.
import assert from "node:assert/strict";
import { test } from "node:test";

import { extraWorkLimits, isWholeDollarsWithin, payLimits } from "./posting-limits.ts";

const ranges = [
  { name: "by the job", limits: payLimits.job, minimum: 10 },
  { name: "by the hour", limits: payLimits.hour, minimum: 8 },
  { name: "extra work", limits: extraWorkLimits, minimum: 5 },
];

for (const { name, limits, minimum } of ranges) {
  test(`${name} accepts exactly the whole-dollar amounts in range`, () => {
    // Cover every dollar from -1 through one past the cap. Step through all 99 nonzero
    // cent remainders in a different order from the dollar amounts.
    const seed = 770;
    for (let dollars = -1; dollars <= 100_000; dollars++) {
      const whole = dollars * 100;
      const partial = whole + 1 + ((seed + dollars * 37) % 99);
      assert.equal(
        isWholeDollarsWithin(whole, limits),
        dollars >= minimum && dollars <= 99_999,
        String(whole),
      );
      assert.equal(isWholeDollarsWithin(partial, limits), false, String(partial));
    }
    for (const cents of [minimum * 100 + 0.5, Number.MAX_SAFE_INTEGER, NaN, Infinity, -Infinity]) {
      assert.equal(isWholeDollarsWithin(cents, limits), false, String(cents));
    }
  });
}
