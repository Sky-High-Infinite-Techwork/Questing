import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { callJobs } from "./call-jobs.ts";

await test("timed work is called with the key, on time, through a slow start and a failure", async (t) => {
  const { mock } = t.mock.method(console, "error", () => undefined);
  // Node prints notices of its own the same way.
  const told = () =>
    mock.calls
      .map(({ arguments: [words] }) => String(words))
      .filter((words) => /timed/.test(words));
  const calls: { at: number; what: string }[] = [];
  const server = createServer((request, response) => {
    const { method = "", url = "", headers } = request;
    calls.push({ at: Date.now(), what: `${method} ${url} ${headers.authorization ?? ""}` });
    // The second call fails and the third gets cut off. Neither may stop the calls.
    if (calls.length === 3) response.destroy();
    else response.writeHead(calls.length === 2 ? 500 : 204).end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, "close");

  // It runs for as long as the program does, so nothing here ever waits for its end.
  void callJobs(`http://127.0.0.1:${String(port)}`, "the-key", { everyMs: 200, startingMs: 10 });
  await sleep(100);
  assert.deepEqual(told(), [], "a server that is still starting is no failure");

  server.listen(port, "127.0.0.1");
  while (calls.length < 5) await sleep(10);
  server.closeAllConnections();
  server.close();

  assert.deepEqual([...new Set(calls.map(({ what }) => what))], ["POST /jobs/run Bearer the-key"]);
  const gaps = calls.slice(1).map(({ at }, index) => at - (calls[index]?.at ?? 0));
  assert.ok(
    gaps.every((gap) => gap >= 150),
    `the calls came ${gaps.join(", ")} ms apart`,
  );
  const [failed, cutOff] = told();
  assert.match(failed ?? "", /got 500/);
  assert.match(cutOff ?? "", /got no answer/);
});
