// The contract for the weather in a person's town, which Home draws in its sky.
import { z } from "zod";

import { defineAction } from "../action.ts";
import { moment } from "../fields.ts";
import { serviceTowns } from "../service-area.ts";

/** Asked with a town, never with where the person is. */
export const loadWeather = defineAction({
  input: z.object({ town: z.enum(serviceTowns) }),
  output: z.object({
    weather: z.enum(["clear", "cloudy", "rain", "snow"]),
    /** By the server's clock, so the phone can tell when it is too old to show. */
    readAt: moment,
  }),
  failures: ["weather_unavailable"],
});
