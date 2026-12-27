// Robin signs up on a bad signal, lands on Home, opens the app again, and logs in on a new phone.
import assert from "node:assert/strict";

import type { PhoneJourney } from "../phone-journey.ts";
import { logIn } from "../phone-log-in.ts";
import { newestCode, textsIn } from "../texts.ts";
import { assertNothingLeaked, robin, withDatabase } from "./people.ts";

export const journey: PhoneJourney = async (phone) => {
  const { relay, taps, world } = phone;
  const { firstName, lastName } = robin;
  const robins = () =>
    withDatabase(world.databaseUrl, (db) =>
      db.profile.findMany({
        where: { phone: robin.phone },
        select: { town: true, findsWork: true },
      }),
    );

  // No signal while asking for a code.
  await phone.cutSignal();
  phone.openApp();
  await taps("accounts/sign-up.yaml", {
    FIRST_NAME: firstName,
    LAST_NAME: lastName,
    PHONE: robin.phone.slice(-10),
  });
  await phone.pictures("no-signal-for-a-code");
  assert.deepEqual(textsIn(world.textsFile), []);
  await phone.bringSignalBack();
  await taps("accounts/ask-again.yaml");

  // The account is made, but the phone never hears it. The same code still gets Robin in.
  const code = newestCode(world.textsFile, robin.phone);
  relay.loseReplies(true);
  await taps("accounts/type-code.yaml", { CODE: code, THEN: "That didn.t send.*" });
  assert.equal((await robins()).length, 1, "The account was made, only the answer was lost.");
  relay.loseReplies(false);
  await taps("accounts/send-code-again.yaml", { CODE: code });

  await taps("accounts/onboarding.yaml", { FIRST_NAME: firstName });
  await phone.pictures("home");
  assert.deepEqual(await robins(), [{ town: "Afton", findsWork: true }]);

  // Robin is still signed in after the app was closed, even with no signal.
  phone.closeApp();
  await phone.cutSignal();
  phone.openApp();
  await taps("accounts/home-no-signal.yaml", { FIRST_NAME: firstName });
  await phone.pictures("home-no-signal");
  await phone.bringSignalBack();
  await taps("accounts/home-signal-back.yaml", { FIRST_NAME: firstName });

  phone.closeApp();
  phone.installFresh();
  phone.openApp();
  await logIn(phone, robin);
  await phone.pictures("logged-in");
  assert.equal((await robins()).length, 1, "Logging in made a second account.");
  await assertNothingLeaked(world);
};
