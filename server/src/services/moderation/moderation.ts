// The service that scores words and photos: which one the server gets, and the stand-in used in tests.
import type { Services } from "../slots.ts";

type Moderation = Services["moderation"];

/**
 * Picks the service from the server settings. Only a test server gets the stand-in. Any other server
 * refuses, so everything waits, and a forgotten setting can never let words or photos up unchecked.
 */
export function chooseModeration(
  settings: Readonly<Record<string, string | undefined>>,
): Moderation {
  return settings.QUESTING_SITE === "test" ? testModeration : refuseModeration;
}

/** Finds nothing wrong with anything, and sends nothing anywhere. */
const testModeration: Moderation = {
  leavesOurServer: false,
  scoreWords: () =>
    Promise.resolve({
      harassment: 0,
      threat: 0,
      hate: 0,
      sexual: 0,
      sexual_minors: 0,
      self_harm: 0,
      violence: 0,
      illegal: 0,
    }),
  scorePhoto: () => Promise.resolve({ sexual: 0, violence: 0, self_harm: 0 }),
};

const noService = () =>
  Promise.reject(new Error("There is no service to check words and photos on this server"));
const refuseModeration: Moderation = {
  leavesOurServer: false,
  scoreWords: noService,
  scorePhoto: noService,
};
