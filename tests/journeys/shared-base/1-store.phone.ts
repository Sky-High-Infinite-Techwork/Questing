// What the app saves is encrypted on a real phone build, and is still there after a restart.
import assert from "node:assert/strict";

import type { PhoneJourney } from "../phone-journey.ts";
import { waitUntil } from "../wait.ts";

export const journey: PhoneJourney = async ({ relay, openApp, closeApp }) => {
  // The app's own check says what it found in the address it asks for. See app/journey/store-check.ts.
  const found = () =>
    relay.seen
      .map(({ path }) => decodeURIComponent(path))
      .filter((path) => path.startsWith("/journey/store/"));

  openApp();
  await waitUntil("the app to check its store", 60_000, () => found().length === 1);
  assert.deepEqual(found(), ["/journey/store/new"]);

  closeApp();
  openApp();
  await waitUntil("the app to check its store again", 60_000, () => found().length === 2);
  assert.equal(found()[1], "/journey/store/kept");
};
