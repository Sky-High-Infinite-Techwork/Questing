// The journeys' `send` against the server's real entry point, with one small action that changes something.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { text } from "node:stream/consumers";
import { test } from "node:test";

import * as settings from "@questing/shared/actions/settings";
import { appVersion } from "@questing/shared/app-version";

import { answerAction } from "../../server/src/actions/answer.ts";
import { registerActions } from "../../server/src/actions/handlers.ts";
import { withTestDatabase } from "../database.ts";
import { createSend } from "./server-journey.ts";

const commit = "3f786850e387550fdab836ed7e6dc881de23001b";
const rake = { name: "Rake" };

await test("a journey can send an action that changes something, and repeat it", async () => {
  await withTestDatabase(async ({ db, poster }) => {
    const happened: string[] = [];
    const received: IncomingHttpHeaders[] = [];
    const actions = registerActions(settings, {
      addTool: {
        who: "signed_in",
        kind: "write",
        run: (input, _person, { happenedAt }) => {
          happened.push(happenedAt.toISOString());
          return Promise.resolve({ ok: true, data: input });
        },
      },
    });
    const person = { accountId: poster.id, sessionId: randomUUID() };
    const findPerson = (token: string) => Promise.resolve(token === "pat-token" ? person : null);
    const answer = async (url: string, headers: IncomingHttpHeaders, body: string) => {
      const request = new Request(`http://localhost${url}`, {
        method: "POST",
        headers: headers as Record<string, string>,
        body,
      });
      const name = url.replace("/actions/", "");
      return answerAction(request, name, { actions, findPerson, db, clock: () => new Date() });
    };
    const server = createServer((incoming, reply) => {
      received.push(incoming.headers);
      void text(incoming)
        .then((body) => answer(incoming.url ?? "", incoming.headers, body))
        .then(async (response) => {
          const body = await response.text();
          reply.writeHead(response.status).end(body);
        })
        .catch((error: unknown) => {
          reply.writeHead(500).end(String(error));
        });
    }).listen(0, "127.0.0.1");
    await once(server, "listening");
    const { port } = server.address() as AddressInfo;
    const send = createSend(`http://127.0.0.1:${String(port)}`, commit);

    try {
      const tap = { requestId: randomUUID(), happenedAt: "2027-01-04T18:30:00.000Z" };
      const added = { ok: true, data: rake };
      assert.deepEqual(await send("addTool", rake, { token: "pat-token", tap }), added);
      assert.deepEqual(await send("addTool", rake, { token: "pat-token", tap }), added);
      assert.deepEqual(happened, [tap.happenedAt], "one tap ran once, at the time it was given");
      assert.equal(received[0]?.["x-questing-app-version"], String(appVersion));
      assert.equal(received[0]["x-questing-app-commit"], commit);

      const noTap = await send("addTool", rake, { token: "pat-token" });
      assert.equal(!noTap.ok && noTap.code, "bad_input");
      const signedOut = await send("addTool", rake, { tap });
      assert.equal(!signedOut.ok && signedOut.code, "not_signed_in");
    } finally {
      server.close();
      server.closeAllConnections();
    }
  });
});
