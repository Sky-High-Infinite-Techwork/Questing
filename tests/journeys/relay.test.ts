import assert from "node:assert/strict";
import { once } from "node:events";
import { Agent, createServer, get, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";

import { createRelay, type Relay, stopLosingPath, storeReportPath } from "./relay.ts";
import { checkServerAnswersApp } from "./same-commit.ts";
import { freePort, waitUntil } from "./wait.ts";

/** Some cloud machines have only the older kind of address. GitHub's have both. */
const hasNewerAddress = await canListenOn("::1");

/** Tries it for a moment, because some machines don't allow asking for the list of addresses. */
async function canListenOn(host: string): Promise<boolean> {
  const server = createServer().listen(0, host);
  try {
    await once(server, "listening");
  } catch {
    return false;
  }
  server.close();
  return true;
}

/**
 * Asks straight from this machine, with an agent of its own. On a machine with a proxy, `fetch` sends
 * `[::1]` there unless NO_PROXY has it with the brackets, and the proxy can't reach this machine.
 */
async function askDirectly(url: string): Promise<number | undefined> {
  const [answer] = (await once(get(url, { agent: new Agent() }), "response")) as [IncomingMessage];
  answer.resume();
  return answer.statusCode;
}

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
    assert.equal(await askDirectly(`http://${other}:${String(port)}/build`), 201);
    assert.deepEqual(
      relay.seen.map(({ method, path, appCommit }) => ({ method, path, appCommit })),
      [
        { method: "POST", path: "/actions/post", appCommit: "abc" },
        { method: "GET", path: "/build", appCommit: undefined },
      ],
    );
    assert.doesNotMatch(JSON.stringify(relay.seen), /hello|secret/);
  });
});

await test("a relay says when each request came, and if it was answered or the app stopped waiting", async () => {
  const slow = createServer(({ url }, reply) => {
    if (url === "/quick") reply.end("here");
  }).listen(0, "127.0.0.1");
  await once(slow, "listening");
  try {
    await withRelay(async ({ relay, url }) => {
      relay.passTo(`http://127.0.0.1:${String((slow.address() as AddressInfo).port)}`);
      const before = Date.now();
      await (await fetch(`${url}/quick`)).text();
      const app = new AbortController();
      const asking = fetch(`${url}/slow`, { signal: app.signal });
      await waitUntil("the slow request", 10_000, () => relay.seen.length === 2);
      assert.equal(relay.seen[1]?.ended, "no answer yet");
      app.abort();
      await assert.rejects(asking);
      await waitUntil("the end of it", 10_000, () => relay.seen[1]?.ended !== "no answer yet");
      const [quick, late] = relay.seen;
      assert.match(quick?.ended ?? "", /^answered 200 after \d+ ms$/);
      assert.match(late.ended, /^cut off with no whole answer after \d+ ms$/);
      assert.ok(Date.parse(quick?.cameAt ?? "") >= before);
    });
  } finally {
    slow.close();
    slow.closeAllConnections();
  }
});

await test("a relay can pass everything on to another server from then on", async () => {
  const other = createServer((_, reply) => reply.end("the other server")).listen(0, "127.0.0.1");
  await once(other, "listening");
  try {
    await withRelay(async ({ relay, url }) => {
      await fetch(`${url}/first`);
      relay.passTo(`http://127.0.0.1:${String((other.address() as AddressInfo).port)}`);
      assert.equal(await (await fetch(`${url}/second`)).text(), "the other server");
      assert.deepEqual(
        relay.seen.map(({ path }) => path),
        ["/first", "/second"],
      );
    });
  } finally {
    other.close();
    other.closeAllConnections();
  }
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

await test("the app's storage report hangs, also once the signal is back, and nothing else gets through", async () => {
  await withRelay(async ({ relay, url, reached }) => {
    relay.askForStandIn();
    await relay.close();
    await relay.hangStoreReport();
    let isOver = false;
    const report = fetch(`${url}${storeReportPath}kept`).finally(() => (isOver = true));
    await waitUntil("the report", 10_000, () => relay.seen.length === 1);
    await assert.rejects(fetch(url, { method: "POST", body: "pay" }));
    await assert.rejects(fetch(`${url}/journey/outbox/1/0/nobody/nothing`));
    await relay.open();
    assert.equal((await fetch(url)).status, 201);
    assert.equal(isOver, false);
    assert.equal(relay.seen[0]?.ended, "no answer yet");
    assert.deepEqual(reached, [""]);
    await relay.close();
    await assert.rejects(report);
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

await test("replies stay lost until that is turned off", async () => {
  await withRelay(async ({ relay, url, reached }) => {
    relay.loseReplies(true);
    await assert.rejects(fetch(url, { method: "POST", body: "one" }));
    await assert.rejects(fetch(url, { method: "POST", body: "two" }));
    assert.deepEqual(reached, ["one", "two"]);
    relay.loseReplies(false);
    assert.equal((await fetch(url)).status, 201);
  });
});

await test("one action's replies can be lost while everything else is answered", async () => {
  await withRelay(async ({ relay, url, reached }) => {
    relay.loseReplies("/actions/postQuest");
    await assert.rejects(fetch(`${url}/actions/postQuest`, { method: "POST", body: "one" }));
    assert.equal((await fetch(`${url}/build`)).status, 201);
    await assert.rejects(fetch(`${url}/actions/postQuest`, { method: "POST", body: "two" }));
    assert.deepEqual(reached, ["one", "", "two"]);
    relay.loseReplies(false);
    assert.equal((await fetch(`${url}/actions/postQuest`, { method: "POST" })).status, 201);
  });
});

await test("taps can end the lost replies themselves, and the server never hears of it", async () => {
  await withRelay(async ({ relay, url, reached }) => {
    relay.loseReplies(true);
    await assert.rejects(fetch(url, { method: "POST", body: "one" }));
    assert.equal((await fetch(`${url}${stopLosingPath}`)).status, 204);
    assert.equal((await fetch(url, { method: "POST", body: "two" })).status, 201);
    assert.deepEqual(reached, ["one", "two"]);
    assert.equal(relay.seen.length, 2);
  });
});

await test("a taken port stops the run", async () => {
  await withRelay(async ({ port }) => {
    await assert.rejects(createRelay("http://127.0.0.1:1", port).open(), /can't use port/);
  });
});

const commit = "a".repeat(40);
const known = { "the pull request": commit, "the app file": commit };

/** A pretend server whose GET /build answer can change, asked through a relay like the app asks. */
async function withBuild(
  run: (setup: {
    relay: Relay;
    ask: () => Promise<unknown>;
    answers: (status: number, body: string) => void;
    stopServer: () => void;
  }) => Promise<void>,
) {
  let status = 200;
  let body = JSON.stringify({ commit });
  const server = createServer((_, reply) => reply.writeHead(status).end(body));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = await freePort();
  const serverPort = (server.address() as AddressInfo).port;
  const relay = createRelay(`http://127.0.0.1:${String(serverPort)}`, port);
  const stopServer = () => {
    server.close();
    server.closeAllConnections();
  };
  try {
    await relay.open();
    await run({
      relay,
      ask: async () => {
        const headers = { "x-questing-app-commit": commit };
        // Like the app, it carries on when there is no answer.
        await fetch(`http://127.0.0.1:${String(port)}/build`, { headers })
          .then((answer) => answer.text())
          .catch(() => null);
      },
      answers: (newStatus, newBody) => {
        status = newStatus;
        body = newBody;
      },
      stopServer,
    });
  } finally {
    await relay.close();
    stopServer();
  }
}

await test("the app reached the server when a good answer came back through the relay", async () => {
  await withBuild(async ({ relay, ask }) => {
    await ask();
    await checkServerAnswersApp(relay, 0, known, 1000);
    assert.deepEqual(relay.buildAnswers, [{ appCommit: commit, serverCommit: commit }]);
  });
});

await test("a server that is down when the signal comes back fails, even though the app asked", async () => {
  await withBuild(async ({ relay, ask, stopServer }) => {
    await ask();
    const before = relay.buildAnswers.length;
    await relay.close();
    stopServer();
    await relay.open();
    await ask();
    assert.equal(relay.seen.length, 2);
    await assert.rejects(checkServerAnswersApp(relay, before, known, 300), /the server to answer/);
  });
});

await test("an error page or a lost reply is not an answer", async () => {
  await withBuild(async ({ relay, ask, answers }) => {
    relay.loseNextReply();
    await ask();
    answers(500, JSON.stringify({ commit }));
    await ask();
    assert.equal(relay.seen.length, 2);
    await assert.rejects(checkServerAnswersApp(relay, 0, known, 300), /the server to answer/);
  });
});

await test("an answer with another commit, or none, fails and names the server", async () => {
  for (const [body, named] of [
    [JSON.stringify({ commit: "b".repeat(40) }), "b".repeat(40)],
    ["not json", "missing"],
  ] as const) {
    await withBuild(async ({ relay, ask, answers }) => {
      await ask();
      answers(200, body);
      await ask();
      await assert.rejects(
        checkServerAnswersApp(relay, 1, known, 1000),
        new RegExp(`the server: ${named}`),
      );
    });
  }
});

await test("the app is asked for the test screen only once a journey wants it, and that is not counted", async () => {
  await withRelay(async ({ relay, url }) => {
    const ask = async () => (await fetch(`${url}/journey/outbox/1/0/nobody/nothing`)).text();
    assert.equal(await ask(), "got ");
    relay.askForStandIn();
    assert.equal(await ask(), '{"standIn":true}');
    assert.equal(relay.seen.length, 1);
  });
});
