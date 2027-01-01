// Asks for the weather through the one entry point, the way the phone does.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";

import { connectDatabase } from "../../../prisma/client.ts";
import { answerAction } from "../../actions/answer.ts";
import type { Services, Weather } from "../slots.ts";
import { createWeatherActions } from "./load-weather.ts";
import { chooseWeather } from "./weather.ts";

const rowan = { accountId: "5f0c2f3e-7f0b-4a55-9d55-0f6b0c1d2e3f", sessionId: "made-up" };
const noon = "2027-01-04T19:00:00.000Z";
const secret = "made-up-key-in-an-error";
const unavailable = {
  ok: false,
  code: "weather_unavailable",
  message: "We couldn’t get the weather. Try again later.",
};

interface Asking {
  weather?: Services["weather"];
  input?: unknown;
  token?: string;
  isClosed?: boolean;
  waitMs?: number;
  clock?: () => Date;
}

async function ask({
  weather = chooseWeather({ QUESTING_SITE: "test" }),
  input = { town: "Auburn" },
  token = "rowan-token",
  isClosed = false,
  waitMs,
  clock = () => new Date(noon),
}: Asking = {}): Promise<unknown> {
  const request = new Request("https://questing.test/actions/loadWeather", {
    method: "POST",
    body: JSON.stringify(input),
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
  });
  const response = await answerAction(request, "loadWeather", {
    actions: createWeatherActions({ weather, clock, ...(waitMs !== undefined && { waitMs }) }),
    findPerson: (given) => Promise.resolve(given === "rowan-token" ? { ...rowan, isClosed } : null),
    db: connectDatabase(""),
    clock,
  });
  return response.json();
}

/** What reached the log, which must never say more than that there was no answer. */
function watchLog(t: TestContext) {
  const log = t.mock.method(console, "error", () => {});
  // Node prints its own warnings through here too.
  return () =>
    log.mock.calls
      .map(({ arguments: words }) => words)
      .filter(([first]) => !String(first).startsWith("(node:"));
}

await test("a signed-in phone gets the weather in the town it asked about", async () => {
  for (const [town, weather] of [
    ["Afton", "clear"],
    ["Alpine", "cloudy"],
    ["Auburn", "rain"],
    ["Bedford", "snow"],
  ]) {
    const answer = { ok: true, data: { weather, readAt: noon } };
    assert.deepEqual(await ask({ input: { town } }), answer);
  }
});

await test("the time is when the answer came, not when it was asked for", async () => {
  let now = new Date("2027-01-04T18:59:50Z");
  const slow = {
    now: () => {
      now = new Date(noon);
      return Promise.resolve<Weather>("snow");
    },
  };
  const answer = { ok: true, data: { weather: "snow", readAt: noon } };
  assert.deepEqual(await ask({ weather: slow, clock: () => now }), answer);
});

await test("no one else is told, and a town we don't serve is never looked up", async (t) => {
  const now = t.mock.fn(() => Promise.resolve<Weather>("clear"));
  const code = async (asking: Asking) =>
    ((await ask({ weather: { now }, ...asking })) as { code: string }).code;
  assert.equal(await code({ token: "stolen" }), "not_signed_in");
  assert.equal(await code({ isClosed: true }), "account_closed");
  assert.equal(await code({ input: { town: "Jackson" } }), "bad_input");
  assert.equal(await code({ input: {} }), "bad_input");
  assert.equal(now.mock.callCount(), 0);
});

await test("a server with no weather service says it has none", async (t) => {
  const logged = watchLog(t);
  assert.deepEqual(await ask({ weather: chooseWeather({}) }), unavailable);
  assert.deepEqual(logged(), [["The weather service did not answer"]]);
});

await test("a service that fails is not repeated to the phone or the log", async (t) => {
  const logged = watchLog(t);
  const broken = { now: () => Promise.reject(new Error(secret)) };
  assert.deepEqual(await ask({ weather: broken }), unavailable);
  assert.deepEqual(logged(), [["The weather service did not answer"]]);
});

await test("a service that never answers doesn't hold the phone up", async (t) => {
  const logged = watchLog(t);
  const silent = { now: () => new Promise<Weather>(() => {}) };
  assert.deepEqual(await ask({ weather: silent, waitMs: 5 }), unavailable);
  assert.deepEqual(logged(), [["The weather service did not answer"]]);
});
