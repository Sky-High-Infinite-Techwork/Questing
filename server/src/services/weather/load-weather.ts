// Tells the phone the weather in a town. Home shows clear skies when there is no answer.
import * as contracts from "@questing/shared/actions/weather";
import type { ServiceTown } from "@questing/shared/service-area";

import { registerActions, type RegisteredActions } from "../../actions/handlers.ts";
import type { Services, Weather } from "../slots.ts";

interface Setup {
  readonly weather: Services["weather"];
  readonly clock: () => Date;
  readonly waitMs?: number;
}

/** Well under the 20 seconds the app waits for an answer. */
const longestWaitMs = 10_000;

const unavailable = {
  ok: false,
  code: "weather_unavailable",
  message: "We couldn’t get the weather. Try again later.",
} as const;

export function createWeatherActions({
  weather,
  clock,
  waitMs = longestWaitMs,
}: Setup): RegisteredActions {
  /** Null when the service fails, or takes too long. */
  const ask = (town: ServiceTown) =>
    new Promise<Weather | null>((resolve) => {
      const giveUp = () => {
        // The service's own reason can hold its key, so it stays out of the log.
        console.error("The weather service did not answer");
        resolve(null);
      };
      const timer = setTimeout(giveUp, waitMs);
      void weather
        .now(town)
        .then(resolve, giveUp)
        .finally(() => {
          clearTimeout(timer);
        });
    });

  return registerActions(contracts, {
    loadWeather: {
      who: "signed_in",
      kind: "read",
      run: async ({ town }) => {
        const now = await ask(town);
        if (now === null) return unavailable;
        return { ok: true, data: { weather: now, readAt: clock().toISOString() } };
      },
    },
  });
}
