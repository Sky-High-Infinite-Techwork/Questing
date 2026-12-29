// The app opens on the welcome with a signal and with none, and is the same commit as the server and the
// pull request. Someone who logs in gets the four tabs.
import assert from "node:assert/strict";

import type { PhoneJourney } from "../phone-journey.ts";
import { logIn } from "../phone-log-in.ts";
import { checkServerAnswersApp } from "../same-commit.ts";
import { people } from "../seed/world.ts";
import { commitUnderTest } from "../world.ts";

export const journey: PhoneJourney = async (phone) => {
  const { relay } = phone;
  const known = { "the pull request": commitUnderTest(), "the app file": phone.commitInApp };

  phone.openApp();
  await phone.taps("smoke/welcome.yaml");
  await phone.pictures("signal");

  await checkServerAnswersApp(relay, 0, known);

  phone.closeApp();
  await phone.cutSignal();
  const sentBefore = relay.seen.length;
  phone.openApp();
  await phone.taps("smoke/welcome.yaml");
  await phone.pictures("no-signal");
  assert.equal(relay.seen.length, sentBefore, "The app reached the server with the signal cut.");

  phone.closeApp();
  const answersBefore = relay.buildAnswers.length;
  await phone.bringSignalBack();
  phone.openApp();
  await checkServerAnswersApp(relay, answersBefore, known);

  await logIn(phone, people.sam);
  await phone.taps("smoke/tabs.yaml");
  await phone.pictures("tabs");
};
