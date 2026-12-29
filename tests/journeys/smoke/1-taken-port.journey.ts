// Another run's server is already on the port, and answers like ours would. No journey may talk to it.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";

import { commitUnderTest, startWorld } from "../world.ts";

await test("a server whose port is taken stops the journey with its own message", async () => {
  const other = createServer((_, reply) => reply.end("{}")).listen(0, "127.0.0.1");
  await once(other, "listening");
  const PORT = String((other.address() as AddressInfo).port);
  try {
    await assert.rejects(async () => {
      const world = await startWorld(commitUnderTest(), { PORT });
      world.stop();
    }, /The server didn't start\. Error: It stopped\.[^]*EADDRINUSE/);
  } finally {
    other.close();
    other.closeAllConnections();
  }
});
