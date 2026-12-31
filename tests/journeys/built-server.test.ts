import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { json } from "node:stream/consumers";
import { test } from "node:test";

import { doFirstWork } from "./built-server.ts";
import { people } from "./seed/world.ts";

/** A server that gives every request this answer. */
async function withAnswer(
  status: number,
  body: unknown,
  steps: (url: string, asked: unknown[]) => Promise<void>,
): Promise<void> {
  const asked: unknown[] = [];
  const server = createServer((incoming, reply) => {
    void json(incoming).then((sent) => {
      asked.push([incoming.method, incoming.url, sent]);
      reply.writeHead(status).end(typeof body === "string" ? body : JSON.stringify(body));
    });
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    await steps(`http://127.0.0.1:${String((server.address() as AddressInfo).port)}`, asked);
  } finally {
    server.close();
  }
}

await test("the first work asks one real action, with a number nobody has", async () => {
  await withAnswer(422, { ok: false, code: "unknown_number" }, async (url, asked) => {
    assert.ok((await doFirstWork(url)) >= 0);
    const phone = "+13075550199";
    assert.deepEqual(asked, [["POST", "/actions/requestLogInCode", { phone }]]);
    assert.ok(Object.values(people).every((person) => person.phone !== phone));
  });
});

await test("any other answer stops the run and says what it was", async () => {
  await withAnswer(500, { ok: false, code: "server_error" }, async (url) => {
    await assert.rejects(doFirstWork(url), /isn't ready.* 500: .*server_error/);
  });
  // A code was really sent, so the number belongs to somebody.
  await withAnswer(200, { ok: true, data: {} }, async (url) => {
    await assert.rejects(doFirstWork(url), /isn't ready.* 200: /);
  });
});

await test("the right words in the wrong answer stop the run too", async () => {
  const code = "unknown_number";
  const wrong: [number, unknown][] = [
    [200, { ok: false, code }],
    [500, { ok: false, code }],
    [422, { ok: true, code }],
    [422, { ok: "false", code }],
    [422, { code }],
    [422, { ok: false, code: "bad_input", message: `"${code}"` }],
    [422, { ok: false, code: [code] }],
    [422, [{ ok: false, code }]],
    [422, null],
    [422, `{"ok":false,"code":"${code}"`],
    [422, ""],
  ];
  for (const [status, body] of wrong) {
    await withAnswer(status, body, async (url) => {
      await assert.rejects(
        doFirstWork(url),
        new RegExp(`isn't ready.* ${String(status)}: `),
        JSON.stringify(body),
      );
    });
  }
});
