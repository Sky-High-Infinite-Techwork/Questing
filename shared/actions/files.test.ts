// Checks the rules in the file upload contract.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import { startUpload } from "./files.ts";

const megabyte = 1024 * 1024;

function accepts(contentType: string, sizeBytes: number, questId: string | null = null): boolean {
  return startUpload.input.safeParse({ questId, file: { contentType, sizeBytes } }).success;
}

test("a photo or a video can be sent, with or without a job", () => {
  assert.equal(accepts("image/jpeg", 1), true);
  assert.equal(accepts("video/mp4", 1, randomUUID()), true);
});

test("a file that is not a photo or a video is refused", () => {
  for (const type of ["image/svg+xml", "text/html", "application/pdf", ""]) {
    assert.equal(accepts(type, 1), false, type);
  }
});

test("a photo can be 25 MB and a video 500 MB, and no file is empty", () => {
  assert.equal(accepts("image/heic", 25 * megabyte), true);
  assert.equal(accepts("image/heic", 25 * megabyte + 1), false);
  assert.equal(accepts("video/quicktime", 500 * megabyte), true);
  assert.equal(accepts("video/quicktime", 500 * megabyte + 1), false);
  assert.equal(accepts("image/png", 0), false);
});

test("the place to send a file is always a secure address", () => {
  const upload = { fileId: randomUUID(), expiresAt: "2027-01-04T19:00:00Z" };
  const secure = (uploadUrl: string) =>
    startUpload.output.safeParse({ ...upload, uploadUrl }).success;
  assert.equal(secure("https://files.example/a"), true);
  assert.equal(secure("http://files.example/a"), false);
});
