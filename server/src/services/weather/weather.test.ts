// Which server may make up the weather, and what the stand-in says for each town.
import assert from "node:assert/strict";
import { Socket } from "node:net";
import { test } from "node:test";

import { serviceTowns, type ServiceTown } from "@questing/shared/service-area";

import { chooseWeather } from "./weather.ts";

await test("a test server has weather for every town, of every kind, and never asks the network", async (t) => {
  const connect = t.mock.method(Socket.prototype, "connect");
  const weather = chooseWeather({ QUESTING_SITE: "test" });
  const seen = await Promise.all(serviceTowns.map((town) => weather.now(town)));
  assert.deepEqual(new Set(seen), new Set(["clear", "cloudy", "rain", "snow"]));
  assert.equal(connect.mock.callCount(), 0);
});

await test("a town keeps its weather, so a journey knows what to expect", async () => {
  for (const weather of [1, 2].map(() => chooseWeather({ QUESTING_SITE: "test" }))) {
    assert.equal(await weather.now("Afton"), "clear");
    assert.equal(await weather.now("Alpine"), "cloudy");
    assert.equal(await weather.now("Auburn"), "rain");
    assert.equal(await weather.now("Bedford"), "snow");
    assert.equal(await weather.now("Afton"), "clear");
  }
});

await test("a town outside the service area has no weather", async () => {
  const weather = chooseWeather({ QUESTING_SITE: "test" });
  for (const town of ["Jackson", "afton", ""]) {
    await assert.rejects(weather.now(town as ServiceTown), { message: "unknown town" }, town);
  }
});

await test("every server but a test one refuses to make up the weather", async () => {
  const message = "There is no weather service on this server";
  for (const settings of [
    {},
    { QUESTING_SITE: "live" },
    { QUESTING_SITE: "Test" },
    { QUESTING_SITE: "" },
  ]) {
    await assert.rejects(chooseWeather(settings).now("Afton"), { name: "Error", message });
  }
});
