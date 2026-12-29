// Someone lost a phone, and signs it out from the one they still have.
import assert from "node:assert/strict";

import { loadMyPhones } from "@questing/shared/actions/contact";

import { serverJourney } from "../server-journey.ts";
import { newestCode } from "../texts.ts";
import {
  assertFailed,
  assertNothingLeaked,
  assertWorked,
  robin,
  tokenIn,
  withDatabase,
} from "./people.ts";

await serverJourney("a lost phone is signed out from the other one", async (tools) => {
  const { send, textsFile, databaseUrl } = tools;
  const { phone } = robin;
  assertWorked(await send("requestSignUpCode", robin));
  const signUpCode = newestCode(textsFile, phone);
  const lost = tokenIn(await send("signUp", { ...robin, code: signUpCode, phoneModel: "Pixel 8" }));
  assertWorked(await send("requestLogInCode", { phone }));
  const logInCode = newestCode(textsFile, phone);
  const mine = tokenIn(await send("logIn", { phone, code: logInCode, phoneModel: "iPhone 12" }));

  const phones = async () => {
    const answer = await send("loadMyPhones", {}, { token: mine });
    assertWorked(answer);
    return loadMyPhones.output.parse(answer.data).phones;
  };
  const [first, second, ...more] = await phones();
  assert.ok(first && second);
  assert.equal(more.length, 0);
  assert.deepEqual([first.model, first.isThisPhone], ["iPhone 12", true]);
  assert.deepEqual([second.model, second.isThisPhone], ["Pixel 8", false]);

  assertFailed(await send("signOutPhone", { phoneId: first.id }, { token: mine }), "is_this_phone");
  // Two taps at once, as a slow signal makes people do.
  const signOut = () => send("signOutPhone", { phoneId: second.id }, { token: mine });
  for (const answer of await Promise.all([signOut(), signOut()])) assertWorked(answer);

  assertFailed(await send("loadMyPhones", {}, { token: lost }), "not_signed_in");
  assert.deepEqual(await phones(), [first]);
  assert.equal(await withDatabase(databaseUrl, (db) => db.session.count()), 1);
  await assertNothingLeaked(tools, [lost, mine]);
});
