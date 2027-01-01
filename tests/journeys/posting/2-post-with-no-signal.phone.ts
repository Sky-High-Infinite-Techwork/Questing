// Two posts that the signal gets in the way of, and each is up exactly once. Then someone else logs in on
// the same phone and finds nothing of Pat's.
import assert from "node:assert/strict";

import { assertNothingLeaked, withDatabase } from "../accounts/people.ts";
import type { PhoneJourney } from "../phone-journey.ts";
import { people } from "../seed/world.ts";
import { newestCode } from "../texts.ts";
import { waitUntil } from "../wait.ts";
import { assertPostedOnce, openAsPat, questsCalled } from "./posts.ts";

const lost = "Shovel the front walk";
const waits = "Help stack firewood";
const half = "Clean the gutters";

export const journey: PhoneJourney = async (phone) => {
  const { relay, taps, world } = phone;
  const { lee, pat } = people;

  // The server saves it, and the phone never hears so.
  await openAsPat(phone);
  await taps("posting/start.yaml", { TITLE: lost });
  await taps("posting/add-place.yaml", { ADDRESS: "12 Test Lane" });
  await taps("posting/review.yaml");
  relay.loseReplies("/actions/postQuest");
  await taps("posting/send.yaml", { BUTTON: "Post quest", THEN: "Waiting to send." });
  await waitUntil(
    "the post to be sent again after its answer was lost",
    60_000,
    () => relay.seen.filter(({ path }) => path === "/actions/postQuest").length > 1,
  );
  await assertPostedOnce(phone, lost);
  relay.loseReplies(false);
  await taps("posting/live-now.yaml");
  await assertPostedOnce(phone, lost);

  // No signal at all, and the app is closed while the post waits.
  await taps("posting/start.yaml", { TITLE: waits });
  await taps("posting/review.yaml");
  await phone.cutSignal();
  await taps("posting/send.yaml", { BUTTON: "Post quest", THEN: "Waiting to send." });
  await phone.pictures("waiting");
  phone.closeApp();
  phone.openApp();
  await taps("posting/waiting-again.yaml", { TITLE: waits });
  await phone.pictures("waiting-in-your-quests");
  assert.equal((await questsCalled(phone, waits)).length, 0);
  await phone.bringSignalBack();
  await taps("posting/went-out.yaml", { TITLE: waits });
  await waitUntil(
    "the post that waited to go out",
    30_000,
    async () => (await questsCalled(phone, waits)).length > 0,
  );
  await assertPostedOnce(phone, waits);

  // Pat leaves a half-written post, and is signed out from another phone.
  await taps("posting/leave-half.yaml", { TITLE: half });
  await withDatabase(world.databaseUrl, (db) =>
    db.session.deleteMany({ where: { accountId: pat.id } }),
  );
  // An open app hears it only when it next asks the server something, and opening it does that.
  phone.closeApp();
  phone.openApp();
  await taps("accounts/sign-in-ended.yaml", { PHONE: lee.phone.slice(-10) });
  await taps("accounts/next-person.yaml", {
    CODE: newestCode(world.textsFile, lee.phone),
    THEN: "Good .*, Lee",
  });
  await taps("posting/nothing-of-pat.yaml");
  assert.equal((await questsCalled(phone, half)).length, 0);
  await assertNothingLeaked(world);
};
