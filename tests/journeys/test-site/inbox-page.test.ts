// A failed check on the inbox page may not put a code, or anything else on the page, in a public log.
import assert from "node:assert/strict";
import { test } from "node:test";
import { inspect } from "node:util";

import { assertLacks, assertShows, codeOn } from "./inbox-page.ts";

const page = "<p>307-555-0120</p><p>Your code is 482913</p>";

await test("checks on the inbox page pass and fail as they should", () => {
  assertShows(page, /307-555-0120/);
  assertLacks(page, /307-555-0200/);
  assert.equal(codeOn(page), "482913");
});

for (const [name, check] of [
  [
    "a missing number",
    () => {
      assertShows(page, /307-555-0199/);
    },
  ],
  [
    "a number that shouldn't be there",
    () => {
      assertLacks(page, /307-555-0120/);
    },
  ],
  ["a page with no code", () => codeOn(page.replace("482913", "48291"))],
] as const) {
  await test(`${name} fails without showing the page`, () => {
    assert.throws(check, (error: Error) => {
      for (const printed of [error.message, inspect(error)]) {
        assert.ok(!/48291|Your code is|<p>/.test(printed), "The failure shows the page.");
      }
      return true;
    });
  });
}
