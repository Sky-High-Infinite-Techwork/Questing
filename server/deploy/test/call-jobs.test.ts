import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { syncBuiltinESMExports } from "node:module";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { setImmediate as letItRun } from "node:timers/promises";

import { callJobs } from "./call-jobs.ts";

await test("timed work is called with the key, on time, through a slow start and a failure", async (t) => {
  const { mock } = t.mock.method(console, "error", () => undefined);
  // Node prints notices of its own the same way.
  const told = () =>
    mock.calls
      .map(({ arguments: [words] }) => String(words))
      .filter((words) => /timed/.test(words));
  const received: string[] = [];
  const server = createServer((request, response) => {
    const { method = "", url = "", headers } = request;
    received.push(`${method} ${url} ${headers.authorization ?? ""}`);
    // The second call fails and the third gets cut off. Neither may stop the calls.
    if (received.length === 3) response.destroy();
    else response.writeHead(received.length === 2 ? 500 : 204).end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, "close");

  // The clock only moves when the test moves it, so a busy machine can't change when a call is sent.
  // A call can reach the server late, so the times are when each one was sent.
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 0 });
  syncBuiltinESMExports(); // Without it, a wait that a file imported by name still follows the real clock.
  t.after(() => {
    t.mock.timers.reset();
    syncBuiltinESMExports();
  });
  const sentAt: number[] = [];
  let answer: Promise<unknown> = Promise.resolve();
  const realFetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", (...call: Parameters<typeof fetch>) => {
    sentAt.push(Date.now());
    const response = realFetch(...call);
    answer = response.catch(() => undefined);
    return response;
  });
  const callDone = async () => {
    await letItRun();
    await answer;
    await letItRun();
  };
  const moveClock = async (ms: number) => {
    t.mock.timers.tick(ms);
    await callDone();
  };

  // It runs for as long as the program does, so nothing here ever waits for its end.
  void callJobs(`http://127.0.0.1:${String(port)}`, "the-key", {
    everyMs: 60_000,
    startingMs: 500,
  });
  await callDone();
  await moveClock(499);
  await moveClock(1);
  assert.deepEqual(told(), [], "a server that is still starting is no failure");

  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  await moveClock(500);
  for (let minute = 0; minute < 4; minute += 1) {
    await moveClock(59_999);
    await moveClock(1);
  }
  server.closeAllConnections();
  server.close();

  assert.deepEqual(sentAt, [0, 500, 1_000, 61_000, 121_000, 181_000, 241_000]);
  assert.deepEqual(received, Array<string>(5).fill("POST /jobs/run Bearer the-key"));
  const [failed, cutOff] = told();
  assert.match(failed ?? "", /got 500/);
  assert.match(cutOff ?? "", /got no answer/);
});
