// Checks the rules in the file upload contract.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import { afterSending, openFile, startUpload } from "./files.ts";

const megabyte = 1024 * 1024;

function accepts(contentType: string, sizeBytes: number, questId: string | null = null): boolean {
  return startUpload.input.safeParse({ questId, file: { contentType, sizeBytes } }).success;
}

test("a photo or a video can be sent, with or without a job", () => {
  assert.equal(accepts("image/jpeg", 1), true);
  assert.equal(accepts("video/mp4", 1, randomUUID()), true);
  assert.equal(accepts("video/mp4", 1, "the fence job"), false);
});

test("a file that is not a JPEG photo or a video is refused", () => {
  for (const type of [
    "image/heic",
    "image/png",
    "image/webp",
    "image/svg+xml",
    "text/html",
    "application/pdf",
    "",
  ]) {
    assert.equal(accepts(type, 1), false, type);
  }
});

test("a photo can be 25 MB and a video 500 MB, and no file is empty", () => {
  assert.equal(accepts("image/jpeg", 25 * megabyte), true);
  assert.equal(accepts("image/jpeg", 25 * megabyte + 1), false);
  assert.equal(accepts("video/quicktime", 500 * megabyte), true);
  assert.equal(accepts("video/quicktime", 500 * megabyte + 1), false);
  assert.equal(accepts("image/jpeg", 0), false);
  assert.equal(accepts("image/jpeg", 1.5), false);
});

test("a file's address is always secure, unless it is on this same machine", () => {
  const upload = {
    fileId: randomUUID(),
    uploadHeaders: { "Content-Type": "image/jpeg", "If-None-Match": "*" },
    expiresAt: "2027-01-04T19:00:00Z",
  };
  const opened = { contentType: "image/jpeg", expiresAt: "2027-01-04T19:00:00Z" };
  const checks = {
    send: (uploadUrl: string) => startUpload.output.safeParse({ ...upload, uploadUrl }).success,
    open: (openUrl: string) => openFile.output.safeParse({ ...opened, openUrl }).success,
  };
  for (const [name, isAllowed] of Object.entries(checks)) {
    for (const url of ["https://files.example/a", "http://localhost:4310/files/a"]) {
      assert.equal(isAllowed(url), true, `${name} ${url}`);
    }
    for (const url of [
      "http://files.example/a",
      "http://localhost.example/a",
      "http://localhost@files.example/a",
      "http://127.0.0.1/a",
      "ftp://localhost/a",
      "",
    ]) {
      assert.equal(isAllowed(url), false, `${name} ${url}`);
    }
  }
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
  assert.equal(afterSending(null, 1), "send_again");
  assert.equal(afterSending(0, 1), "send_again");
  assert.equal(afterSending(412, 1), "arrived");
});

test("each answer from the store has one next step", () => {
  const steps = {
    arrived: [200, 201, 204, 299, 412],
    send_again: [408, 409, 429, 500, 503, 599],
    start_over: [100, 199, 300, 301, 399, 400, 403, 404, 411, 413, 425],
  };
  for (const [step, statuses] of Object.entries(steps)) {
    for (const status of statuses) assert.equal(afterSending(status, 1), step, String(status));
  }
});

test("a file that fails on a second link stops, so it can't use up someone's data", () => {
  assert.equal(afterSending(403, 1), "start_over");
  assert.equal(afterSending(403, 2), "give_up");
  assert.equal(afterSending(400, 3), "give_up");
  // A busy store or a lost signal can still clear up on the second link.
  assert.equal(afterSending(503, 2), "send_again");
  assert.equal(afterSending(412, 2), "arrived");
});
