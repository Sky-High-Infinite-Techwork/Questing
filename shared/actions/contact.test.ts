// Checks the rules in the contracts for the phone number, the email and the signed-in phones.
import assert from "node:assert/strict";
import { test } from "node:test";

import { logIn, signUp } from "./accounts.ts";
import { changeNumber, loadMyNumberAndEmail, loadMyPhones, setEmail } from "./contact.ts";

const id = "5f0c2f3e-7f0b-4a55-9d55-0f6b0c1d2e3f";
const noon = "2027-01-04T19:00:00.000Z";

test("an email comes out tidy, so the same one typed two ways is one email", () => {
  assert.equal(setEmail.input.parse({ email: "  Rowan@Example.com " }).email, "rowan@example.com");
});

test("an email is one plain address, and never a list, a name or a hidden character", () => {
  const refused = [
    "",
    "rowan",
    "rowan@example",
    "rowan@example.com, june@example.com",
    "rowan@example.com;june@example.com",
    "rowan@example.com june@example.com",
    "Rowan <rowan@example.com>",
    "rowan@example.com\r\nBcc: june@example.com",
    "rowan\u2028@example.com",
    "rowan\u200b@example.com",
    "\u202erowan@example.com",
    `${"a".repeat(250)}@example.com`,
    null,
    ["rowan@example.com"],
  ];
  for (const email of refused) {
    assert.equal(setEmail.input.safeParse({ email }).success, false, JSON.stringify(email));
  }
});

test("a new number is typed like the one at sign up, with the same kind of code", () => {
  const typed = { phone: "(307) 555-0100", code: "012345" };
  assert.deepEqual(changeNumber.input.parse(typed), { phone: "+13075550100", code: "012345" });
  assert.equal(changeNumber.input.safeParse({ ...typed, code: "12345" }).success, false);
});

test("a phone can say its model when it signs in, and an odd one never stops a sign-in", () => {
  const typed = { phone: "307-555-0100", code: "482913" };
  const person = { ...typed, firstName: "Rowan", lastName: "Hale" };
  for (const signIn of [
    (phoneModel?: unknown) => logIn.input.parse({ ...typed, phoneModel }),
    (phoneModel?: unknown) => signUp.input.parse({ ...person, phoneModel }),
  ]) {
    assert.equal(signIn(" iPhone 12 ").phoneModel, "iPhone 12");
    for (const odd of [undefined, null, "", "  ", 12, "a".repeat(61)]) {
      assert.equal(signIn(odd).phoneModel, undefined, String(odd));
    }
  }
  assert.equal(logIn.input.safeParse(typed).success, true);
});

test("an email that waits is told apart from a confirmed one, and both can be there", () => {
  const phone = "+13075550100";
  const unconfirmedEmail = { address: "new@example.com", linkExpiresAt: noon };
  for (const answer of [
    { phone, email: null, unconfirmedEmail: null },
    { phone, email: null, unconfirmedEmail },
    { phone, email: "rowan@example.com", unconfirmedEmail },
  ]) {
    assert.deepEqual(loadMyNumberAndEmail.output.parse(answer), answer);
  }
});

test("a signed-in phone can be listed with no model and no town", () => {
  const phone = { id, isThisPhone: true, model: null, town: null, lastUsedAt: noon };
  assert.deepEqual(loadMyPhones.output.parse({ phones: [phone] }), { phones: [phone] });
});
