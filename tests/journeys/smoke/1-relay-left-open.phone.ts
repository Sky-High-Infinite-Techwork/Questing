// The app opens with a signal and with none, and is the same commit as the server and the pull request.
import assert from "node:assert/strict";

import type { PhoneJourney } from "../phone-journey.ts";
import { waitUntil } from "../wait.ts";

export const journey: PhoneJourney = async (phone) => {
  const { relay } = phone;

  phone.openApp();
  phone.taps("smoke/tabs.yaml");
  await phone.pictures("signal");

  await waitUntil("the app to reach the server", 30_000, () => relay.seen.length > 0);
  phone.closeApp();
  // Trial: the relay is left open on purpose.
  const before = relay.seen.length;
  phone.openApp();
  phone.taps("smoke/tabs.yaml");
  await phone.pictures("no-signal");
  assert.equal(relay.seen.length, before, "The app reached the server with the signal cut.");

  phone.closeApp();
  phone.openApp();
  await waitUntil("the app to reach the server again", 30_000, () => relay.seen.length > before);
};
