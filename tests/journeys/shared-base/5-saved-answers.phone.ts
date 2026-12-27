// What a screen loaded is still there with its age after the app closes and opens with no signal, and
// it becomes the server's newest by itself once the signal is back.
import type { PhoneJourney } from "../phone-journey.ts";
import { startOutboxServer } from "./outbox-server.ts";

export const journey: PhoneJourney = async ({ world, relay, openApp, closeApp, ...phone }) => {
  const server = await startOutboxServer(world.databaseUrl);
  try {
    relay.passTo(server.url);
    openApp();
    server.showAccount("sam");
    await phone.taps("shared-base/loaded.yaml");
    // Coming back after a while, when the server has closed the app's connections, isn't "no signal".
    await phone.taps("shared-base/loaded.yaml");

    await phone.cutSignal();
    closeApp();
    server.appClosed();
    // The phone can't know this yet, so what it shows next is what it saved.
    await server.moveTo("sam", "Thayne");
    openApp();
    await phone.taps("shared-base/saved.yaml");
    await phone.pictures("saved-with-no-signal");

    await phone.bringSignalBack();
    await phone.taps("shared-base/newest.yaml");
  } catch (error) {
    console.error(`What the app said:\n${server.heard.join("\n")}`);
    throw error;
  } finally {
    await server.stop();
  }
};
