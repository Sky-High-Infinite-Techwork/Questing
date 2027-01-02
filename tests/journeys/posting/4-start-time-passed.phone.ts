// Pat's post waits on the phone for days, so its start passes and the server refuses it. Pat gives it a new
// day and it is up once. A half-written post stays as it was through all of that.
import assert from "node:assert/strict";

import type { PhoneJourney } from "../phone-journey.ts";
import { waitUntil } from "../wait.ts";
import { assertPostedOnce, openAsPat, questsCalled } from "./posts.ts";

const late = "Shovel the front walk";
const half = "Clean the gutters";
/** One of the two quests every journey starts with. It pays $40. */
const other = "Mow the lawn";

export const journey: PhoneJourney = async (phone) => {
  const { pictures, relay, taps, world } = phone;

  await openAsPat(phone);
  await taps("posting/start.yaml", { TITLE: late });
  await taps("posting/add-place.yaml", { ADDRESS: "12 Test Lane" });
  await taps("posting/review.yaml");
  await phone.cutSignal();
  await taps("posting/send.yaml", { BUTTON: "Post quest", THEN: "Waiting to send." });

  // The job was for tomorrow, and the signal comes back three days later.
  relay.passTo(await world.serverLater(3));
  await phone.bringSignalBack();
  await taps("posting/refused.yaml", { TITLE: late });
  await pictures("refused");
  assert.equal((await questsCalled(phone, late)).length, 0);

  await taps("posting/leave-half.yaml", { TITLE: half });
  await taps("posting/to-posted.yaml");
  await taps("posting/change-pay.yaml", { TITLE: other, PAY: "45" });
  assert.equal((await assertPostedOnce(phone, other)).payCents, 4500);

  await taps("posting/fix-day.yaml", { TITLE: late });
  // The server saves it and the phone never hears so, so the phone sends the fixed post again.
  relay.loseReplies("/actions/postQuest");
  const sentBefore = sends(relay.seen);
  await taps("posting/send.yaml", { BUTTON: "Post quest", THEN: "Waiting to send." });
  await waitUntil(
    "the fixed post to be sent again after its answer was lost",
    60_000,
    () => sends(relay.seen) > sentBefore + 1,
  );
  relay.loseReplies(false);
  await taps("posting/live-now.yaml");
  const posted = await assertPostedOnce(phone, late);
  assert.ok(posted.startsAt.getTime() > Date.now() + 3 * 24 * 60 * 60_000);

  await taps("posting/half-still-there.yaml", { TITLE: half });
  assert.equal((await questsCalled(phone, half)).length, 0);
};

function sends(seen: readonly { readonly path: string }[]): number {
  return seen.filter(({ path }) => path === "/actions/postQuest").length;
}
