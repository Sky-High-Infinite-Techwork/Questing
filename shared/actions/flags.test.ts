import { strictEqual } from "node:assert";
import { test } from "node:test";

import { isFeatureEnabled } from "../flags/index.ts";
import { flagNames } from "../flags/names.ts";
import { loadFlags } from "./flags.ts";

await test("every flag is off until the server says it is on", () => {
  const nothingOn = loadFlags.output.parse({ flags: {} });
  for (const name of flagNames) {
    strictEqual(isFeatureEnabled(name, nothingOn.flags), false);
    const on = loadFlags.output.parse({ flags: { [name]: true } });
    strictEqual(isFeatureEnabled(name, on.flags), true);
  }
});

await test("an older app accepts a flag it doesn't know", () => {
  const { flags } = loadFlags.output.parse({ flags: { fromANewerServer: true, video: false } });
  strictEqual(isFeatureEnabled("video", flags), false);
});

await test("a flag is only ever on or off", () => {
  for (const video of ["true", 1, null]) {
    strictEqual(loadFlags.output.safeParse({ flags: { video } }).success, false);
  }
  strictEqual(loadFlags.output.safeParse({}).success, false);
});
