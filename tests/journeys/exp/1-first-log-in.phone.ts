import type { PhoneJourney } from "../phone-journey.ts";
import { people } from "../seed/world.ts";

export const journey: PhoneJourney = async ({ openApp, relay, taps }) => {
  relay.askForStandIn();
  openApp();
  try {
    await taps("accounts/log-in.yaml", { PHONE: people.sam.phone.slice(-10) });
  } finally {
    for (const { method, path, cameAt, ended } of relay.seen)
      console.info(`EXP relay ${cameAt} ${method} ${path} ${ended}`);
  }
};
