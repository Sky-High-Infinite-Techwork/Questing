// Checks the rules in the account contracts.
import assert from "node:assert/strict";
import { test } from "node:test";

import type { ActionInput } from "../action.ts";
import { finishOnboarding, loadMyAccount, logIn, signUp, startIdCheck } from "./accounts.ts";

const answers: ActionInput<typeof finishOnboarding> = {
  town: "Afton",
  travelRadiusMiles: 25,
  findsWork: true,
  postsQuests: false,
  jobTypes: ["Yard work"],
  emergencyContact: { name: "Sam Lee", phone: "(307) 555-0101", relationship: "Friend" },
  promiseAccepted: true,
};

test("signing up and logging in turn the same typed number into the same account number", () => {
  const code = "482913";
  const person = { firstName: "Rowan", lastName: "Hale", phone: "307-555-0100", code };
  assert.equal(
    signUp.input.parse(person).phone,
    logIn.input.parse({ phone: "+1 (307) 555-0100", code }).phone,
  );
});

test("a code is exactly six digits, and keeps a leading zero", () => {
  const phone = "307-555-0100";
  assert.equal(logIn.input.parse({ phone, code: "012345" }).code, "012345");
  for (const code of ["12345", "1234567", "12a456", 123456]) {
    assert.equal(logIn.input.safeParse({ phone, code }).success, false, String(code));
  }
});

test("signing in gives the phone an end key, and still works from a server that has none yet", () => {
  const signedIn = { accountId: "5f0c2f3e-7f0b-4a55-9d55-0f6b0c1d2e3f", sessionToken: "token" };
  for (const { output } of [signUp, logIn]) {
    assert.equal(output.parse({ ...signedIn, endKey: "key" }).endKey, "key");
    assert.equal(output.safeParse(signedIn).success, true);
    assert.equal(output.safeParse({ ...signedIn, endKey: "" }).success, false);
  }
});

test("onboarding can skip the emergency contact", () => {
  assert.equal(finishOnboarding.input.safeParse(answers).success, true);
  assert.equal(
    finishOnboarding.input.safeParse({ ...answers, emergencyContact: null }).success,
    true,
  );
});

test("onboarding needs a reason to be here and the promise", () => {
  assert.equal(finishOnboarding.input.safeParse({ ...answers, findsWork: false }).success, false);
  assert.equal(
    finishOnboarding.input.safeParse({ ...answers, promiseAccepted: false }).success,
    false,
  );
});

test("finding work needs a kind of work, and each kind only once", () => {
  const fits = (change: object) =>
    finishOnboarding.input.safeParse({ ...answers, ...change }).success;
  assert.equal(fits({ jobTypes: [] }), false);
  assert.equal(fits({ jobTypes: ["Yard work", "Yard work"] }), false);
  assert.equal(fits({ jobTypes: ["Yard work", " Yard work "] }), false);
  assert.equal(fits({ jobTypes: ["Yard work", "Snow removal"] }), true);
  assert.equal(fits({ findsWork: false, postsQuests: true, jobTypes: [] }), true);
});

test("the ID check only opens a secure page", () => {
  assert.equal(startIdCheck.output.safeParse({ checkUrl: "https://id.example/a" }).success, true);
  assert.equal(startIdCheck.output.safeParse({ checkUrl: "http://id.example/a" }).success, false);
  assert.equal(startIdCheck.output.safeParse({ checkUrl: "javascript:alert(1)" }).success, false);
});

test("a person who has not finished onboarding has no town", () => {
  const account = {
    accountId: "5f0c2f3e-7f0b-4a55-9d55-0f6b0c1d2e3f",
    firstName: "Rowan",
    town: null,
    findsWork: false,
    postsQuests: false,
    isIdVerified: false,
  };
  assert.deepEqual(loadMyAccount.output.parse(account), account);
  // An older server says nothing about the standing.
  const paused = { ...account, standing: "paused" };
  assert.deepEqual(loadMyAccount.output.parse(paused), paused);
  assert.equal(loadMyAccount.output.safeParse({ ...account, town: "" }).success, false);
  assert.equal(loadMyAccount.output.safeParse({ ...account, town: undefined }).success, false);
});
