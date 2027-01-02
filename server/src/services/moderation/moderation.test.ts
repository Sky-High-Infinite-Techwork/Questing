// Which server may pass words and photos without a real check.
import assert from "node:assert/strict";
import { Socket } from "node:net";
import { test } from "node:test";

import { chooseModeration } from "./moderation.ts";

await test("a test server finds nothing wrong, and never asks the network", async (t) => {
  const connect = t.mock.method(Socket.prototype, "connect");
  const moderation = chooseModeration({ QUESTING_SITE: "test" });
  assert.equal(moderation.leavesOurServer, false);
  const scores = [
    ...Object.values(await moderation.scoreWords("Mow the lawn")),
    ...Object.values(await moderation.scorePhoto(new Uint8Array([1]))),
  ];
  assert.deepEqual(new Set(scores), new Set([0]));
  assert.equal(connect.mock.callCount(), 0);
});

await test("every server but a test one refuses, so nothing goes up unchecked", async () => {
  const message = "There is no service to check words and photos on this server";
  for (const settings of [
    {},
    { QUESTING_SITE: "live" },
    { QUESTING_SITE: "Test" },
    { QUESTING_SITE: "" },
  ]) {
    const moderation = chooseModeration(settings);
    await assert.rejects(moderation.scoreWords("Mow the lawn"), { name: "Error", message });
    await assert.rejects(moderation.scorePhoto(new Uint8Array([1])), { name: "Error", message });
  }
});
