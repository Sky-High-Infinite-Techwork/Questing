// What the server told Sam is still there, with its age, after the app closes and opens with no signal.
// The app's own storage report hangs all that time, and the app must not wait for it (job 787).
// It becomes the newest by itself. Then Sam's sign-in ends, and Pat logs in and sees only Pat's own.
import assert from "node:assert/strict";

import type { PhoneJourney } from "../phone-journey.ts";
import { logIn } from "../phone-log-in.ts";
import { storeReportPath } from "../relay.ts";
import { people } from "../seed/world.ts";
import { newestCode } from "../texts.ts";
import { assertNothingLeaked, withDatabase } from "./people.ts";

export const journey: PhoneJourney = async (phone) => {
  const { relay, taps, world } = phone;
  const { pat, sam } = people;

  relay.askForStandIn();
  phone.openApp();
  await logIn(phone, sam, "Sam in Afton");
  // Coming back to the app after a while isn't "no signal".
  await taps("accounts/answers-loaded.yaml");

  await phone.cutSignal();
  phone.closeApp();
  const askedBefore = relay.seen.length;
  await relay.hangStoreReport();
  // The phone can't know this yet, so what it shows next is what it saved.
  await withDatabase(world.databaseUrl, (db) =>
    db.profile.update({ where: { accountId: sam.id }, data: { town: "Thayne" } }),
  );
  phone.openApp();
  await taps("accounts/answers-saved.yaml");
  await phone.pictures("saved-with-no-signal");
  await phone.bringSignalBack();
  await taps("accounts/answers-newest.yaml");
  const reports = relay.seen
    .slice(askedBefore)
    .filter(({ path }) => path.startsWith(storeReportPath));
  assert.equal(reports[0]?.ended, "no answer yet", "the app's storage report never hung");

  // Like Sam signing this phone out from another one.
  await withDatabase(world.databaseUrl, (db) =>
    db.session.deleteMany({ where: { accountId: sam.id } }),
  );
  await taps("accounts/sign-in-ended.yaml", { PHONE: pat.phone.slice(-10) });
  await taps("accounts/next-person.yaml", {
    CODE: newestCode(world.textsFile, pat.phone),
    THEN: "Pat in Afton",
  });
  await phone.pictures("next-person");
  await assertNothingLeaked(world);
};
