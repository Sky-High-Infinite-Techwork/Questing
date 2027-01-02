// Checks every action contract at once, so a new one cannot break the shared shape.
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { test } from "node:test";

import type { Action } from "../action.ts";

const common = [
  "not_signed_in",
  "not_allowed",
  "not_found",
  "bad_input",
  "too_many_tries",
  "account_closed",
  "server_error",
  "update_needed",
  "still_running",
  "not_checked_yet",
  "check_not_agreed",
  "taken_back",
];

test("every action lists each of its own failures once, in snake case", async () => {
  const files = readdirSync(import.meta.dirname).filter((name) => !name.endsWith(".test.ts"));
  let checked = 0;
  for (const file of files) {
    const contracts = (await import(`./${file}`)) as Record<string, Partial<Action>>;
    for (const [name, { failures }] of Object.entries(contracts)) {
      if (failures === undefined) continue;
      checked += 1;
      assert.equal(new Set([...failures, ...common]).size, failures.length + common.length, name);
      for (const failure of failures) assert.match(failure, /^[a-z0-9]+(_[a-z0-9]+)*$/, name);
    }
  }
  assert.ok(checked > 0);
});
