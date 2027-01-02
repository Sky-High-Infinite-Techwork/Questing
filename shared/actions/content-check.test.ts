// What the app may ask the check on words and photos.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import { contentReason } from "../choices.ts";
import { contentReasonLines } from "../content-reasons.ts";
import { agreeToCheck, askForAnotherLook, checkPhoto } from "./content-check.ts";

const words = [{ field: "title", text: "Mow the lawn" }];
const fileId = randomUUID();

test("a yes names the words it is for, and a no names none", () => {
  const accepts = (version: unknown) => agreeToCheck.input.safeParse({ version }).success;
  assert.ok(accepts(1) && accepts(null));
  for (const version of [0, -1, 1.5, "1", undefined]) assert.ok(!accepts(version), String(version));
});

test("another look is about the words or one photo, never both, with or without a line", () => {
  const accepts = (refused: object, line: string | null = null) =>
    askForAnotherLook.input.safeParse({ place: "post", refused, line }).success;
  assert.ok(accepts({ words }));
  assert.ok(accepts({ fileId }, "It's a garden knife."));
  assert.ok(accepts({ fileId }, "a".repeat(500)));
  assert.ok(!accepts({ words, fileId }));
  assert.ok(!accepts({ words: [] }));
  assert.ok(!accepts({}));
  assert.ok(!accepts({ fileId }, "a".repeat(501)));
  assert.ok(!accepts({ fileId }, " "));
});

test("a photo can be checked before anything is typed, or with an empty box", () => {
  for (const typed of [[], [{ field: "title", text: " " }]]) {
    assert.ok(checkPhoto.input.safeParse({ fileId, place: "post", words: typed }).success);
  }
  assert.ok(!checkPhoto.input.safeParse({ fileId, place: "elsewhere", words }).success);
});

test("every reason has a line to show", () => {
  for (const reason of contentReason.options) assert.ok(contentReasonLines[reason].length > 0);
});
