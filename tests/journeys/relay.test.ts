import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { networkInterfaces } from "node:os";
import { test } from "node:test";

import { createRelay, type Relay } from "./relay.ts";
import { freePort } from "./wait.ts";

/** Some cloud machines have only the older kind of address. GitHub's have both. */
const hasNewerAddress = Object.values(networkInterfaces())
  .flat()
  .some((place) => place?.address === "::1");

/** A small server that counts what reached it, with a relay in front. */
async function withRelay(
  run: (setup: { relay: Relay; url: string; port: number; reached: string[] }) => Promise<void>,
) {
  const reached: string[] = [];
  const server = createServer((incoming, reply) => {
    let body = "";
    incoming.on("data", (text: Buffer) => (body += text.toString()));
    incoming.on("end", () => {
      reached.push(body);
      reply.writeHead(201, { "x-kind": "test" }).end(`got ${body}`);
    });
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = await freePort();
  const relay = createRelay(
    `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`,
    port,
  );
  try {
    await relay.open();
    await run({ relay, url: `http://127.0.0.1:${String(port)}`, port, reached });
  } finally {
    await relay.close();
    server.close();
    server.closeAllConnections();
  }
}

await test("an open relay passes everything on, on both addresses, and keeps no body or token", async () => {
  await withRelay(async ({ relay, url, port }) => {
    const answer = await fetch(`${url}/actions/post?draft=1`, {
      method: "POST",
      body: "hello",
      headers: { "x-questing-app-commit": "abc", Authorization: "Bearer secret" },
    });
    assert.equal(answer.status, 201);
    assert.equal(answer.headers.get("x-kind"), "test");
    assert.equal(await answer.text(), "got hello");
    const other = hasNewerAddress ? "[::1]" : "127.0.0.1";
    assert.equal((await fetch(`http://${other}:${String(port)}/build`)).status, 201);
    assert.deepEqual(relay.seen, [
      { method: "POST", path: "/actions/post", appCommit: "abc" },
      { method: "GET", path: "/build", appCommit: undefined },
    ]);
  });
});

await test("a closed relay refuses, and works again on the same port", async () => {
  await withRelay(async ({ relay, url, reached }) => {
    await fetch(url);
    await relay.close();
    await assert.rejects(fetch(url), ({ cause }: Error) => {
      return (cause as NodeJS.ErrnoException).code === "ECONNREFUSED";
    });
    assert.equal(relay.seen.length, 1);
    assert.equal(reached.length, 1);
    await relay.open();
    assert.equal((await fetch(url)).status, 201);
  });
});

await test("a lost reply still reached the server, and only the next one is lost", async () => {
  await withRelay(async ({ relay, url, reached }) => {
    relay.loseNextReply();
    await assert.rejects(fetch(url, { method: "POST", body: "pay" }));
    assert.deepEqual(reached, ["pay"]);
    assert.equal((await fetch(url)).status, 201);
  });
});

await test("a taken port stops the run", async () => {
  await withRelay(async ({ port }) => {
    await assert.rejects(createRelay("http://127.0.0.1:1", port).open(), /can't use port/);
  });
});
