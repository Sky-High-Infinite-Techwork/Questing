// For now only: finds out why the next sign-up step sometimes doesn't show on the iPhone.
import type { PhoneJourney } from "../phone-journey.ts";

export const journey: PhoneJourney = async (phone) => {
  phone.openApp();
  for (const start of ["130", "145", "160"]) {
    await phone.taps("hunt/next-step.yaml", { START: start });
  }
};
