// Home's sky moves, and stays still for a person who asked for less movement. It only looks, because on
// the simulated Android one tap on a moving screen took over 7 minutes.
import assert from "node:assert/strict";

import type { PhoneJourney } from "../phone-journey.ts";
import { logIn } from "../phone-log-in.ts";
import { people } from "../seed/world.ts";

export const journey: PhoneJourney = async (phone) => {
  phone.openApp();
  await logIn(phone, people.sam);
  await phone.taps("smoke/home.yaml");
  const still = await phone.watchForMovement("still");
  assert.ok(still.includes(false), "Home moved with Reduce Motion on.");

  phone.closeApp();
  phone.setReduceMotion(false);
  phone.openApp();
  await phone.taps("smoke/home.yaml");
  assert.deepEqual(await phone.watchForMovement("moving"), [true, true], "Home's sky didn't move.");
};
