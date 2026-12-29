// Checks that no hidden detail gets through, and that the picture itself is never touched.
import assert from "node:assert/strict";
import { test } from "node:test";

import { photoWithLocation } from "../tests/photo-with-location.ts";
import { withoutHiddenDetails } from "./photo.ts";

const text = (bytes: Uint8Array) => Buffer.from(bytes).toString("latin1");
const bytes = (...parts: (string | number[] | Uint8Array)[]) =>
  Uint8Array.from(
    Buffer.concat(
      parts.map((part) =>
        typeof part === "string" ? Buffer.from(part, "latin1") : Buffer.from(part),
      ),
    ),
  );

/** One part of a JPEG: its mark, its length, then what it holds. */
const part = (mark: number, content: string) => {
  const length = content.length + 2;
  return bytes([0xff, mark, length >> 8, length & 0xff], content);
};

/** Cleans it, and fails when it isn't a photo. */
function clean(photo: Uint8Array): Uint8Array {
  const cleaned = withoutHiddenDetails(photo);
  assert.ok(cleaned);
  return cleaned;
}

const cleanPhoto = clean(photoWithLocation());

/** The clean photo with something put in right after its start. */
const withPart = (...added: Uint8Array[]) =>
  bytes(cleanPhoto.subarray(0, 2), ...added, cleanPhoto.subarray(2));

await test("the place, the phone and the note are gone", () => {
  const before = text(photoWithLocation());
  for (const hidden of ["Exif", "Example phone", "taken at home"]) {
    assert.ok(before.includes(hidden));
    assert.ok(!text(cleanPhoto).includes(hidden), hidden);
  }
});

await test("the picture's own bytes stay the same", () => {
  const photo = text(photoWithLocation());
  const scan = photo.slice(photo.indexOf("\xff\xda"));
  assert.ok(scan.length > 50);
  assert.ok(text(cleanPhoto).endsWith(scan));
});

await test("a clean photo comes back as it was", () => {
  assert.equal(withoutHiddenDetails(cleanPhoto), cleanPhoto);
});

await test("every other part that can hide something is dropped", () => {
  const hiding = {
    "Exif with a place": part(0xe1, "Exif\0\0GPS 42.7"),
    "an editing app's notes": part(0xe1, "http://ns.adobe.com/xap/1.0/\0<x/>"),
    "a list of more photos": part(0xe2, "MPF\0II*\0"),
    "a news photo's notes": part(0xed, "Photoshop 3.0\x008BIM"),
    "a written note": part(0xfe, "42.7,-110.9"),
    "a small copy": part(0xe0, "JFXX\0\x10"),
    "a small copy in the first part": part(0xe0, "JFIF\0\x01\x02\0\0\x01\0\x01\x01\x01abc"),
    "a kind nobody knows": part(0xe9, "42.7"),
    "a longer Adobe part": part(0xee, "Adobe\0d\0\0\0\0\0 42.7"),
    "extra bytes between parts": bytes([0xff, 0xff, 0xff], part(0xe1, "42.7").subarray(1)),
  };
  for (const [name, added] of Object.entries(hiding)) {
    assert.deepEqual(clean(withPart(added)), cleanPhoto, name);
  }
});

await test("a video or a second photo after the end is dropped", () => {
  assert.deepEqual(clean(bytes(cleanPhoto, "ftypmp42 +42.7-110.9/")), cleanPhoto);
  assert.deepEqual(clean(bytes(cleanPhoto, photoWithLocation())), cleanPhoto);
});

await test("a note between two passes over the picture is dropped", () => {
  const end = cleanPhoto.length - 2;
  const scan = cleanPhoto.subarray(text(cleanPhoto).indexOf("\xff\xda"), end);
  const twoPasses = (between: Uint8Array) =>
    bytes(cleanPhoto.subarray(0, end), between, scan, cleanPhoto.subarray(end));
  const none = twoPasses(bytes());
  assert.equal(withoutHiddenDetails(none), none);
  assert.deepEqual(clean(twoPasses(part(0xfe, "42.7,-110.9"))), none);
});

await test("the colors stay right", () => {
  const colors = withPart(part(0xe2, "ICC_PROFILE\0\x01\x01P3"), part(0xee, "Adobe\0d\0\0\0\0\0"));
  assert.equal(withoutHiddenDetails(colors), colors);
});

await test("anything that isn't a whole JPEG is refused", () => {
  const notPhotos = {
    nothing: bytes(),
    "a PNG": bytes([0x89], "PNG\r\n\x1a\n"),
    "a start and an end only": bytes([0xff, 0xd8, 0xff, 0xd9]),
    "a web page behind a JPEG's start": bytes([0xff, 0xd8, 0xff], "<html>"),
    "a part longer than the file": withPart(bytes([0xff, 0xe1, 0xff, 0xff])).subarray(0, 40),
    "a part with no room for its length": withPart(bytes([0xff, 0xe1, 0, 1])),
    "no picture in it": bytes(
      cleanPhoto.subarray(0, text(cleanPhoto).indexOf("\xff\xda")),
      [0xff, 0xd9],
    ),
  };
  for (const [name, notPhoto] of Object.entries(notPhotos)) {
    assert.equal(withoutHiddenDetails(notPhoto), null, name);
  }
  for (let length = 0; length < cleanPhoto.length; length += 1) {
    assert.equal(withoutHiddenDetails(cleanPhoto.subarray(0, length)), null, String(length));
  }
});
