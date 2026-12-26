// Checks which towns count as inside the service area.
import assert from "node:assert/strict";
import { test } from "node:test";

import { isServiceTown, serviceTowns } from "./service-area.ts";

test("every listed town is inside, and the list is in order with no repeats", () => {
  assert.equal(serviceTowns.every(isServiceTown), true);
  assert.deepEqual([...new Set(serviceTowns)].sort(), [...serviceTowns]);
});

test("towns elsewhere, and what the waitlist sends, are outside", () => {
  for (const town of ["Jackson", "Idaho Falls", "somewhere else", "afton", ""]) {
    assert.equal(isServiceTown(town), false, town);
  }
});
