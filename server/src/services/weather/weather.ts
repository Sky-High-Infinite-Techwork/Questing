// The weather service: which one the server gets, and the stand-in used until a real feed is added.
import { serviceTowns } from "@questing/shared/service-area";

import type { Services, Weather } from "../slots.ts";

type WeatherService = Services["weather"];

const everyWeather: readonly Weather[] = ["clear", "cloudy", "rain", "snow"];

/**
 * Picks the weather service from the server settings. Only a test server gets the stand-in. Any
 * other server refuses, so a forgotten setting can't show made-up weather as if it were real.
 */
export function chooseWeather(
  settings: Readonly<Record<string, string | undefined>>,
): WeatherService {
  return settings.QUESTING_SITE === "test" ? testWeather : refuseWeather;
}

/**
 * Each town always has the same weather, and neighbors in the list differ. So a tester can see every
 * kind by changing towns, and a journey knows what to expect. Afton, the first, is clear.
 */
const testWeather: WeatherService = {
  now: (town) => {
    const weather = everyWeather[serviceTowns.indexOf(town) % everyWeather.length];
    return weather ? Promise.resolve(weather) : Promise.reject(new Error("unknown town"));
  },
};

const refuseWeather: WeatherService = {
  now: () => Promise.reject(new Error("There is no weather service on this server")),
};
