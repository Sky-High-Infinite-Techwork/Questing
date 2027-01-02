// Pat posts a paid job in three steps, finds it under Your quests and raises its pay. Then Pat posts a
// help request that the first person can take, at the same place.
import assert from "node:assert/strict";

import type { PhoneJourney } from "../phone-journey.ts";
import { assertPostedOnce, openAsPat } from "./posts.ts";

const paid = "Shovel the front walk";
const help = "Help stack firewood";
const address = "12 Test Lane";

export const journey: PhoneJourney = async (phone) => {
  const { taps, pictures } = phone;

  await openAsPat(phone);
  await taps("posting/start.yaml", { TITLE: paid });
  await pictures("form");
  await taps("posting/add-place.yaml", { ADDRESS: address });
  await taps("posting/review.yaml");
  await pictures("review");
  await taps("posting/send.yaml", { BUTTON: "Post quest", THEN: "Your quest is live" });
  await pictures("live");
  const posted = await assertPostedOnce(phone, paid);
  assert.deepEqual(
    [posted.kind, posted.payCents, posted.hiringMode, posted.place, posted.town],
    ["paid", 6000, "apply", address, "Afton"],
  );

  await taps("posting/find-it.yaml", { TITLE: paid });
  await pictures("your-quests");
  await taps("posting/change-pay.yaml", { TITLE: paid, PAY: "65" });
  await pictures("your-post");
  assert.equal((await assertPostedOnce(phone, paid)).payCents, 6500);

  await taps("posting/help-request.yaml", { TITLE: help });
  await taps("posting/send.yaml", { BUTTON: "Post help request", THEN: "Your quest is live" });
  const asked = await assertPostedOnce(phone, help);
  assert.deepEqual(
    [asked.kind, asked.payCents, asked.hiringMode, asked.place],
    ["help", null, "first_come", address],
  );
};
