// Next runs this once when a server starts, before it answers anyone.
import { checkSite } from "./deploy/test/check-site.ts";
import { readMapSetting } from "./maps/map-setting.ts";
import { readFlags } from "./src/flags/read-flags.ts";

export function register(): void {
  // Next also builds this for its small "edge" servers, which we don't use and which can't be stopped.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    try {
      checkSite(process.env);
      readFlags(process.env.QUESTING_FLAGS);
      readMapSetting(process.env.QUESTING_MAP_SOURCE);
    } catch (error) {
      // An error alone leaves Next running and answering every request with a failure, so stop it here.
      console.error(`This server won't start. ${error instanceof Error ? error.message : ""}`);
      process.exit(1);
    }
  }
}
