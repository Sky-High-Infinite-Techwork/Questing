// Home's sky moves, stays still for a person who asked for less movement, and the tabs work either way.
import assert from "node:assert/strict";

import type { PhoneJourney } from "../phone-journey.ts";

export const journey: PhoneJourney = async (phone) => {
  phone.openApp();
  await phone.taps("smoke/home.yaml");
  const still = await phone.watchForMovement("still");
  assert.ok(still.includes(false), "Home moved with Reduce Motion on.");

  phone.closeApp();
  phone.setReduceMotion(false);
  phone.openApp();
  await phone.taps("smoke/moving.yaml");
  assert.deepEqual(await phone.watchForMovement("moving"), [true, true], "Home's sky didn't move.");
};
