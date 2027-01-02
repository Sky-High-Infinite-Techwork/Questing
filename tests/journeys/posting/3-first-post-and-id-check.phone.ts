// Robin is new and has no ID check yet. They write a whole post, the app takes only an address it can
// really find, and the ID check is the last thing in the way. Once it passes, the post goes up by itself.
import assert from "node:assert/strict";
import { join } from "node:path";

import { robin, withDatabase } from "../accounts/people.ts";
import type { PhoneJourney } from "../phone-journey.ts";
import { newestCode } from "../texts.ts";
import { afton, assertPostedOnce, questsCalled } from "./posts.ts";

const title = "Shovel the front walk";
const address = "12 Test Lane";

export const journey: PhoneJourney = async (phone) => {
  const { pictures, taps, world } = phone;
  const { firstName, lastName } = robin;

  // The same taps as the sign-up journey, which asks for the first code with no signal.
  phone.standAt(afton);
  await phone.cutSignal();
  phone.openApp();
  await taps("accounts/sign-up.yaml", {
    FIRST_NAME: firstName,
    LAST_NAME: lastName,
    PHONE: robin.phone.slice(-10),
  });
  await phone.bringSignalBack();
  await taps("accounts/ask-again.yaml");
  await taps("accounts/type-code.yaml", {
    CODE: newestCode(world.textsFile, robin.phone),
    THEN: "Where do you live.",
  });
  phone.addContacts(join(import.meta.dirname, "../accounts/maria.vcf"));
  await taps("accounts/emergency-contact.yaml");
  await taps("accounts/onboarding.yaml", { FIRST_NAME: firstName });

  await taps("posting/start.yaml", { TITLE: title });
  await taps("posting/wrong-addresses.yaml");
  await pictures("address-not-found");
  await taps("posting/right-address.yaml", { ADDRESS: address });
  await taps("posting/review.yaml");

  await taps("posting/send.yaml", { BUTTON: "Post quest", THEN: "Verify your ID" });
  assert.equal((await questsCalled(phone, title)).length, 0);
  // Stands in for the real check, which the accounts section builds.
  const { accountId } = await withDatabase(world.databaseUrl, (db) =>
    db.profile.update({ where: { phone: robin.phone }, data: { idVerifiedAt: new Date() } }),
  );
  await taps("posting/id-checked.yaml");
  const posted = await assertPostedOnce(phone, title, accountId);
  // The spot the lookup gave, not the one where the phone is.
  assert.deepEqual(
    [posted.place, posted.town, posted.latitude, posted.longitude],
    [address, "Afton", 42.73, -110.94],
  );
};
