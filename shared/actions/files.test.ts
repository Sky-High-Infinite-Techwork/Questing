// Checks the rules in the file upload contract.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import { afterSending, startUpload } from "./files.ts";

const megabyte = 1024 * 1024;

function accepts(contentType: string, sizeBytes: number, questId: string | null = null): boolean {
  return startUpload.input.safeParse({ questId, file: { contentType, sizeBytes } }).success;
}

test("a photo or a video can be sent, with or without a job", () => {
  assert.equal(accepts("image/jpeg", 1), true);
  assert.equal(accepts("video/mp4", 1, randomUUID()), true);
  assert.equal(accepts("video/mp4", 1, "the fence job"), false);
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
  assert.equal(accepts("image/png", 1.5), false);
});

test("the place to send a file is always a secure address", () => {
  const upload = {
    fileId: randomUUID(),
    uploadHeaders: { "Content-Type": "image/jpeg", "If-None-Match": "*" },
    expiresAt: "2027-01-04T19:00:00Z",
  };
  const secure = (uploadUrl: string) =>
    startUpload.output.safeParse({ ...upload, uploadUrl }).success;
  assert.equal(secure("https://files.example/a"), true);
  assert.equal(secure("http://files.example/a"), false);
});

test("the app is always told which headers to send", () => {
  const upload = {
    fileId: randomUUID(),
    uploadUrl: "https://files.example/a",
    expiresAt: "2027-01-04T19:00:00Z",
  };
  assert.equal(startUpload.output.safeParse(upload).success, false);
});

test("a file whose answer got lost still counts once it has arrived", () => {
  // The file lands, but the phone never hears back. Sending it again is refused.
  assert.equal(afterSending(null), "send_again");
  assert.equal(afterSending(0), "send_again");
  assert.equal(afterSending(412), "arrived");
  assert.equal(afterSending(200), "arrived");
});

test("the app sends again when the store is busy, and starts over when the link is dead", () => {
  for (const status of [408, 409, 429, 500, 503]) {
    assert.equal(afterSending(status), "send_again", String(status));
  }
  for (const status of [301, 400, 403, 404]) {
    assert.equal(afterSending(status), "start_over", String(status));
  }
});
