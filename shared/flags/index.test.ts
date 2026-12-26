import { strictEqual } from "node:assert";
import { test } from "node:test";

import { isFeatureEnabled } from "./index.ts";

await test("enables only the requested feature for this call", () => {
  const flags = Object.freeze({ preview: true, editor: false });
  strictEqual(isFeatureEnabled("preview", flags), true);
  strictEqual(isFeatureEnabled("editor", flags), false);
  strictEqual(isFeatureEnabled("Preview", flags), false);
  strictEqual(isFeatureEnabled("preview"), false);
});

await test("keeps missing settings off", () => {
  strictEqual(isFeatureEnabled("preview", null), false);
  strictEqual(isFeatureEnabled("preview", {}), false);
});

await test("does not coerce malformed values", () => {
  for (const preview of ["true", "false", 1, {}, [], null, undefined]) {
    strictEqual(isFeatureEnabled("preview", { preview }), false);
  }
});

await test("rejects blank names even when configured", () => {
  strictEqual(isFeatureEnabled("", { "": true }), false);
  strictEqual(isFeatureEnabled("  ", { "  ": true }), false);
});

await test("ignores inherited switches", () => {
  const flags: Record<string, unknown> = { __proto__: { preview: true } };
  strictEqual(flags.preview, true);
  strictEqual(isFeatureEnabled("preview", flags), false);
});
