// Exercise the real request gate with local alert handlers. No message leaves this test.
import assert from "node:assert/strict";
import { test } from "node:test";

import { actionHeaders } from "@questing/shared/action";
import * as safety from "@questing/shared/actions/safety";

import { connectDatabase } from "../../prisma/client.ts";
import { answerAction } from "./answer.ts";
import { registerActions } from "./handlers.ts";

test("the app version never blocks a signed-in panic or accident request", async () => {
  const questId = "64c361a6-5469-42fe-82f2-1f3732e7d2ac";
  const alertId = "35a12acb-5d30-43ea-95d8-836f15c35246";
  const received: unknown[] = [];
  const handler = (name: string) =>
    ({
      who: "signed_in",
      kind: "safe",
      run(input: unknown) {
        received.push({ name, input });
        return Promise.resolve({ ok: true, data: { alertId } } as const);
      },
    }) as const;
  const setup = {
    actions: registerActions(safety, {
      sendSilentPanic: handler("sendSilentPanic"),
      reportAccident: handler("reportAccident"),
    }),
    findPerson: () => Promise.resolve({ accountId: "fixture", sessionId: "fixture" }),
    clock: () => new Date("2027-01-04T19:00:00Z"),
    db: connectDatabase(""), // No writes or queries.
  };
  const seed = 770;
  for (let i = 0; i < 256; i++) {
    const value = (seed + 104_729 * i) % 1_000_000;
    const version = [null, "0", "unknown", String(value), "0".repeat(1 + (i % 9))][i % 5];
    const at = i % 2 === 0 ? null : { latitude: value / 10_000 - 50, longitude: 0 };
    for (const name of ["sendSilentPanic", "reportAccident"]) {
      const body = { questId: name === "sendSilentPanic" && i % 3 === 0 ? null : questId, at };
      const request = new Request("https://questing.test/actions/" + name, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer fixture" },
        body: JSON.stringify(body),
      });
      if (version != null) request.headers.set(actionHeaders.appVersion, version);
      const response = await answerAction(request, name, setup);
      assert.equal(response.status, 200, JSON.stringify({ name, version, body }));
      assert.deepEqual(received.splice(0), [{ name, input: body }]);
      assert.deepEqual(await response.json(), { ok: true, data: { alertId } });
    }
  }
});
