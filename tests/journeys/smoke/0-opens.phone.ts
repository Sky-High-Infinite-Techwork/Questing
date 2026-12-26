// The app opens with a signal and with none, and is the same commit as the server and the pull request.
import assert from "node:assert/strict";

import type { PhoneJourney } from "../phone-journey.ts";
import { checkSameCommit } from "../same-commit.ts";
import { waitUntil } from "../wait.ts";
import { commitUnderTest } from "../world.ts";

export const journey: PhoneJourney = async (phone) => {
  const { relay, world } = phone;

  phone.openApp();
  phone.taps("smoke/tabs.yaml");
  await phone.pictures("signal");

  await waitUntil("the app to reach the server", 30_000, () => relay.seen.length > 0);
  const answer = (await (await fetch(`${world.serverUrl}/build`)).json()) as { commit?: string };
  checkSameCommit({
    "the pull request": commitUnderTest(),
    "the app file": phone.commitInApp,
    "the running app": relay.seen.at(-1)?.appCommit,
    "the server": answer.commit,
  });

  phone.closeApp();
  await phone.cutSignal();
  const before = relay.seen.length;
  phone.openApp();
  phone.taps("smoke/tabs.yaml");
  await phone.pictures("no-signal");
  assert.equal(relay.seen.length, before, "The app reached the server with the signal cut.");

  phone.closeApp();
  await phone.bringSignalBack();
  phone.openApp();
  await waitUntil("the app to reach the server again", 30_000, () => relay.seen.length > before);
};
