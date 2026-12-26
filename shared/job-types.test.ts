// Checks which kinds of work Questing offers, and which always need a background check.
import assert from "node:assert/strict";
import { test } from "node:test";

import { alwaysNeedsBackgroundCheck, isJobType, jobTypes } from "./job-types.ts";

test("there are fifteen kinds of work, all accepted, with no repeats", () => {
  assert.equal(jobTypes.length, 15);
  assert.equal(new Set(jobTypes).size, 15);
  assert.equal(jobTypes.every(isJobType), true);
});

test("anything not on the list is refused", () => {
  for (const name of ["Yard work", "childcare", "Moving ", "toString", ""]) {
    assert.equal(isJobType(name), false, name);
  }
});

test("only childcare always needs a background check", () => {
  assert.deepEqual(jobTypes.filter(alwaysNeedsBackgroundCheck), ["Childcare"]);
});
