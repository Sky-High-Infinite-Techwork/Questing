// A new person signs up with a texted code, finishes onboarding, and logs in again later.
import assert from "node:assert/strict";
import { statSync } from "node:fs";

import { serverJourney } from "../server-journey.ts";
import { newestCode, textsIn } from "../texts.ts";
import { assertFailed, assertNothingLeaked, assertWorked, robin, tokenIn } from "./people.ts";

const { phone } = robin;

await serverJourney("Robin signs up, and logs in on a new phone", async (world) => {
  const { send, textsFile } = world;

  assertFailed(await send("requestLogInCode", { phone }), "unknown_number");
  assert.deepEqual(textsIn(textsFile), [], "a number with no account is never texted");

  const asked = await send("requestSignUpCode", robin);
  assertWorked(asked);
  assert.deepEqual(
    Object.keys(asked.data as object),
    ["expiresAt"],
    "the answer never holds the code",
  );
  assert.equal(textsIn(textsFile).length, 1);
  assert.equal(statSync(textsFile).mode & 0o777, 0o600);

  const signUpCode = newestCode(textsFile, phone);
  const signedUp = await send("signUp", { ...robin, code: signUpCode });
  const token = tokenIn(signedUp);

  const isNew = await send("loadMyAccount", {}, { token });
  assertWorked(isNew);
  assert.equal((isNew.data as { town: string | null }).town, null, "onboarding comes next");
  const answers = {
    town: "Afton",
    travelRadiusMiles: 25,
    findsWork: true,
    postsQuests: true,
    jobTypes: ["Snow removal"],
    emergencyContact: null,
    promiseAccepted: true,
  };
  assertWorked(await send("finishOnboarding", answers, { token }));

  assertFailed(await send("requestSignUpCode", robin), "number_taken");
  assertWorked(await send("requestLogInCode", { phone }));
  const loggedIn = await send("logIn", { phone, code: newestCode(textsFile, phone) });
  const newToken = tokenIn(loggedIn);
  assert.notEqual(newToken, token);

  for (const each of [token, newToken]) {
    const account = await send("loadMyAccount", {}, { token: each });
    assertWorked(account);
    const { firstName, town } = account.data as { firstName: string; town: string | null };
    assert.deepEqual({ firstName, town }, { firstName: "Robin", town: "Afton" });
  }
  assertFailed(await send("loadMyAccount", {}, { token: "not a token" }), "not_signed_in");
  await assertNothingLeaked(world, [token, newToken]);
});
