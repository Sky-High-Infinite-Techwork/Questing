import assert from "node:assert/strict";
import { test } from "node:test";

import { publicPreview } from "./preview.ts";

test("a public preview contains only a recognized town", () => {
  const quest = { status: "open" as const, town: "Afton", exactPlace: "private", title: "private" };
  assert.deepEqual(publicPreview(quest), { town: "Afton", label: "Waiting for sign-off" });
});

test("a missing quest or a free-form location yields no preview", () => {
  assert.equal(publicPreview(null), null);
  assert.equal(publicPreview({ status: "open", town: "Afton, private details" }), null);
});

test("private and finished quests have no public preview", () => {
  assert.equal(publicPreview({ status: "private", town: "Afton" }), null);
  assert.equal(publicPreview({ status: "done", town: "Afton" }), null);
});
