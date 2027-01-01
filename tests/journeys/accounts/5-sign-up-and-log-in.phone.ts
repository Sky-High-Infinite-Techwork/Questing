// Robin signs up on a bad signal, tries the waitlist, lands on Home, opens the app again, and logs in on a new phone.
import assert from "node:assert/strict";
import { join } from "node:path";

import type { PhoneJourney } from "../phone-journey.ts";
import { logIn } from "../phone-log-in.ts";
import { relayPort, stopLosingPath } from "../relay.ts";
import { newestCode, textsIn } from "../texts.ts";
import { assertNothingLeaked, robin, waitlist, withDatabase } from "./people.ts";

export const journey: PhoneJourney = async (phone) => {
  const { relay, taps, world } = phone;
  const { firstName, lastName } = robin;
  const robins = () =>
    withDatabase(world.databaseUrl, (db) =>
      db.profile.findMany({
        where: { phone: robin.phone },
        select: {
          town: true,
          findsWork: true,
          emergencyName: true,
          emergencyPhone: true,
          emergencyRelationship: true,
        },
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
  await taps("accounts/lost-answer.yaml", {
    CODE: code,
    STOP_LOSING: `http://127.0.0.1:${String(relayPort)}${stopLosingPath}`,
  });
  const signUps = relay.seen.filter(({ path }) => path === "/actions/signUp");
  assert.ok(signUps.length > 1, "The code was sent again after the answer was lost.");
  assert.equal((await robins()).length, 1, "Sending the code again made a second account.");

  // Outside the area there is only the waitlist. It joins once, after a try with no signal.
  await phone.cutSignal();
  await taps("accounts/waitlist-no-signal.yaml");
  await phone.pictures("waitlist-no-signal");
  assert.deepEqual(await waitlist(world.databaseUrl), []);
  await phone.bringSignalBack();
  await taps("accounts/waitlist.yaml");
  assert.deepEqual(await waitlist(world.databaseUrl), [
    { phone: robin.phone, town: "somewhere else" },
  ]);

  // Picked from the iPhone's own contacts, and typed on Android.
  phone.addContacts(join(import.meta.dirname, "maria.vcf"));
  await taps("accounts/emergency-contact.yaml");
  await phone.pictures("emergency-contact");
  // Maria's contact has a photo. The iPhone's picker saves a copy for the app, which must not stay.
  const saved = phone.savedByApp();
  if (saved) {
    assert.ok(saved.includes("Library/Caches"), "The app's own files weren't found.");
    assert.deepEqual(
      saved.filter((path) => path.startsWith("Library/Caches/Contacts")),
      [],
      "Something from the picked contact stayed on the phone.",
    );
  }
  await taps("accounts/onboarding.yaml", { FIRST_NAME: firstName });
  await phone.pictures("home");
  assert.deepEqual(await robins(), [
    {
      town: "Afton",
      findsWork: true,
      emergencyName: "Maria Ellis",
      emergencyPhone: "+13075550142",
      emergencyRelationship: "Parent",
    },
  ]);
  assert.deepEqual(
    await waitlist(world.databaseUrl),
    [],
    "Someone with a town is off the waitlist.",
  );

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
