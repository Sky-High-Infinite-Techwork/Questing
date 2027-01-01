// Checks that the weather is asked for a town we serve and nothing more, and what an answer holds.
import assert from "node:assert/strict";
import { test } from "node:test";

import { serviceTowns } from "../service-area.ts";
import { loadWeather } from "./weather.ts";

const readAt = "2027-01-04T19:00:00.000Z";

await test("every town we serve can be asked about, and no other", () => {
  for (const town of serviceTowns) assert.deepEqual(loadWeather.input.parse({ town }), { town });
  for (const town of ["Jackson", "afton", "", null, undefined]) {
    assert.equal(loadWeather.input.safeParse({ town }).success, false, String(town));
  }
});

await test("where the person is never goes along", () => {
  const sent = { town: "Afton", latitude: 42.7, longitude: -110.9 };
  assert.deepEqual(loadWeather.input.parse(sent), { town: "Afton" });
});

await test("an answer is one of four kinds of weather, with when it was read", () => {
  for (const weather of ["clear", "cloudy", "rain", "snow"]) {
    assert.deepEqual(loadWeather.output.parse({ weather, readAt }), { weather, readAt });
  }
  for (const answer of [
    { weather: "fog", readAt },
    { weather: null, readAt },
    { weather: "rain" },
    { weather: "rain", readAt: "noon" },
    { readAt },
  ]) {
    assert.equal(loadWeather.output.safeParse(answer).success, false, JSON.stringify(answer));
  }
});
