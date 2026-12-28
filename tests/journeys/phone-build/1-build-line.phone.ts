// The line on the welcome says the app and the server are the same version, says so when there is no
// signal, and puts itself right when the signal is back.
import type { PhoneJourney } from "../phone-journey.ts";

export const journey: PhoneJourney = async (phone) => {
  phone.openApp();
  await phone.taps("phone-build/same-version.yaml");
  await phone.pictures("same-version");

  phone.closeApp();
  await phone.cutSignal();
  phone.openApp();
  await phone.taps("phone-build/no-signal.yaml");
  await phone.pictures("no-signal");

  await phone.bringSignalBack();
  await phone.taps("phone-build/same-version.yaml");
};
