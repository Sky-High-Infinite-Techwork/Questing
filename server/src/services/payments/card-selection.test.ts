import assert from "node:assert/strict";
import { test } from "node:test";

import { createMemoryLedger } from "./ledger.ts";
import { choosePayments } from "./payments.ts";

test("a pretend hold binds both card references to its key without returning them", async () => {
  process.env.QUESTING_SITE = "test";
  const payments = choosePayments({ QUESTING_SITE: "test" }, createMemoryLedger());
  const choice = { cardId: "test-card", providerRef: "test-method" };
  const id = await payments.hold("test", 100, choice);
  assert.equal(await payments.hold("test", 100, choice), id);
  assert.deepEqual(await payments.findHold("test"), { id, cents: 100, state: "held" });
  for (const other of [
    undefined,
    { ...choice, cardId: "another" },
    { ...choice, providerRef: "other" },
  ]) {
    await assert.rejects(payments.hold("test", 100, other), { reason: "invalid" });
  }
  await payments.capture(id);
  assert.equal(await payments.hold("test", 100, choice), id);
  assert.deepEqual(await payments.readHold(id), {
    id,
    cents: 100,
    state: "captured",
    paidTo: null,
  });
});
