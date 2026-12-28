// Checks the field types that tidy or limit what people type.
import assert from "node:assert/strict";
import { test } from "node:test";

import { cents, jobPlace, moment, reading, travelRadius, usPhone, words } from "./fields.ts";

test("a US number comes out the same however it was typed", () => {
  for (const typed of ["(307) 555-0100", "307.555.0100", "+1 307 555 0100", "13075550100"]) {
    assert.equal(usPhone.parse(typed), "+13075550100");
  }
});

test("a number that is not a US number is refused", () => {
  for (const typed of ["", "555-0100", "+44 20 7946 0958", "307 555 0100 x12", "007 555 0100"]) {
    assert.equal(usPhone.safeParse(typed).success, false, typed);
  }
});

test("words lose the spaces around them, and only spaces is not enough", () => {
  assert.equal(words(5).parse("  Rake "), "Rake");
  assert.equal(words(5).safeParse("   ").success, false);
  assert.equal(words(5).safeParse("Shovel").success, false);
});

test("money is whole cents that the database can hold", () => {
  assert.equal(cents.safeParse(0).success, true);
  for (const amount of [-1, 10.5, "100", 2 ** 31, Number.NaN]) {
    assert.equal(cents.safeParse(amount).success, false, String(amount));
  }
});

test("a person can go as far as they like, in whole miles that the database can hold", () => {
  for (const miles of [1, 25, 501, 3000, 2 ** 31 - 1]) {
    assert.equal(travelRadius.safeParse(miles).success, true, String(miles));
  }
  for (const miles of [0, -5, 10.5, "25", "", null, 2 ** 31, Number.NaN, Infinity]) {
    assert.equal(travelRadius.safeParse(miles).success, false, String(miles));
  }
});

test("a moment must be in UTC", () => {
  assert.equal(moment.safeParse("2027-01-04T19:00:00.000Z").success, true);
  assert.equal(moment.safeParse("2027-01-04T12:00:00-07:00").success, false);
  assert.equal(moment.safeParse("2027-01-04").success, false);
});

test("a moment can't be in year 0, which the database refuses", () => {
  assert.equal(moment.safeParse("0001-01-01T00:00:00Z").success, true);
  assert.equal(moment.safeParse("0000-12-31T23:59:59Z").success, false);
});

test("a place must be on the map", () => {
  const place = {
    address: "1 Main St",
    town: "Afton",
    state: "WY",
    latitude: 42.7,
    longitude: -111,
  };
  assert.equal(jobPlace.safeParse(place).success, true);
  assert.equal(jobPlace.safeParse({ ...place, latitude: 91 }).success, false);
  assert.equal(jobPlace.safeParse({ ...place, state: "Wyoming" }).success, false);
});

test("a reading says where, how exact and when", () => {
  const read = {
    latitude: 42.7,
    longitude: -111,
    accuracyMeters: 8.5,
    readAt: "2027-01-04T19:00:00.000Z",
  };
  assert.deepEqual(reading.parse(read), read);
  for (const wrong of [
    { latitude: 91 },
    { accuracyMeters: -1 },
    { accuracyMeters: Infinity },
    { accuracyMeters: null },
    { readAt: undefined },
    { readAt: "2027-01-04T12:00:00-07:00" },
  ]) {
    const changed = { ...read, ...wrong };
    assert.equal(reading.safeParse(changed).success, false, JSON.stringify(wrong));
  }
});
