// Checks which apps the server turns away for being too old.
import assert from "node:assert/strict";
import { test } from "node:test";

import { appVersion, isTooOld, oldestAppVersion } from "./app-version.ts";

test("an app older than the oldest that works is too old, and newer ones never are", () => {
  assert.equal(isTooOld("2", 3), true);
  assert.equal(isTooOld("3", 3), false);
  assert.equal(isTooOld("10", 3), false);
});

test("a missing or unreadable version counts as the first app", () => {
  for (const sent of [null, "", "  ", "abc", "-5", "1.5", "NaN", "1e9", "99999999999"]) {
    assert.equal(isTooOld(sent, 1), false, String(sent));
    assert.equal(isTooOld(sent, 2), true, String(sent));
  }
});

test("the app we ship is never too old for its own server", () => {
  assert.equal(isTooOld(String(appVersion)), false);
  assert.ok(Number.isInteger(appVersion) && Number.isInteger(oldestAppVersion));
});
