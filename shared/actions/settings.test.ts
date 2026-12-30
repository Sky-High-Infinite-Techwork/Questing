// Checks the rules in the profile, settings and account contracts.
import assert from "node:assert/strict";
import { test } from "node:test";

import { deleteAccount, signOut, startBackgroundCheck, updateProfile } from "./settings.ts";

test("a profile change sends only what changed", () => {
  assert.deepEqual(updateProfile.input.parse({ largerText: true }), { largerText: true });
});

test("a phone that still has Sage saved can save its other changes, and Sage is left out", () => {
  const sent = { palette: "sage", colorMode: "dark" };
  assert.deepEqual(updateProfile.input.parse(sent), { colorMode: "dark" });
});

test("a name cannot be emptied, but a bio can", () => {
  assert.equal(updateProfile.input.safeParse({ firstName: "" }).success, false);
  assert.equal(updateProfile.input.safeParse({ firstName: null }).success, false);
  assert.equal(updateProfile.input.safeParse({ bio: null }).success, true);
});

test("a person can pick light, dark, or auto to follow the phone", () => {
  for (const colorMode of ["light", "dark", "auto"]) {
    assert.equal(updateProfile.input.safeParse({ colorMode }).success, true);
  }
  assert.equal(updateProfile.input.safeParse({ colorMode: "dim" }).success, false);
});

test("an emergency contact needs a real phone number", () => {
  const accepts = (phone: string) =>
    updateProfile.input.safeParse({
      emergencyContact: { name: "Sam Lee", phone, relationship: "Friend" },
    }).success;
  assert.equal(accepts("(307) 555-0101"), true);
  assert.equal(accepts("555-0101"), false);
});

test("a background check needs the disclosure read and the consent given", () => {
  const agreed = { disclosureRead: true, consentGiven: true, feeCents: 3500 };
  const accepts = (extra: object) =>
    startBackgroundCheck.input.safeParse({ ...agreed, ...extra }).success;
  assert.equal(accepts({}), true);
  assert.equal(accepts({ disclosureRead: false }), false);
  assert.equal(accepts({ consentGiven: false }), false);
});

test("an account is only deleted when the person confirms", () => {
  const accepts = (confirmed: boolean) =>
    deleteAccount.input.safeParse({ confirmed, portfolioEmail: null }).success;
  assert.equal(accepts(true), true);
  assert.equal(accepts(false), false);
});

test("nothing about a person's jobs can stop them deleting their account", () => {
  assert.deepEqual(deleteAccount.failures, []);
});

test("signing out takes an end key or nothing, and its answer says nothing", () => {
  assert.deepEqual(signOut.input.parse({}), {});
  assert.deepEqual(signOut.input.parse({ endKey: "key" }), { endKey: "key" });
  // An empty key must not pass as no key, or it would end the sign-in in use.
  assert.equal(signOut.input.safeParse({ endKey: "" }).success, false);
  assert.equal(signOut.input.safeParse({ endKey: null }).success, false);
  assert.deepEqual(signOut.output.parse({ accountId: "someone" }), {});
  assert.deepEqual(signOut.failures, []);
});
