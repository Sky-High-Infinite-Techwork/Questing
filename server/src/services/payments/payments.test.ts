// Which server may pretend to take payments, and how a journey asks it to fail.
import assert from "node:assert/strict";
import { appendFile, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";

import type { Hold } from "../slots.ts";
import { createMemoryLedger, type Ledger } from "./ledger.ts";
import { choosePayments } from "./payments.ts";
import { createTestPayments, type PaymentControl } from "./stand-in.ts";

// This is a test server, unless a test says otherwise.
process.env.QUESTING_SITE = "test";

async function setUpJourney(t: TestContext) {
  const folder = await mkdtemp(join(tmpdir(), "questing-payments-"));
  t.after(() => rm(folder, { recursive: true }));
  const file = join(folder, "payments.jsonl");
  const settings = { QUESTING_SITE: "test", QUESTING_PAYMENTS_FILE: file };
  const ask = (control: PaymentControl) => appendFile(file, JSON.stringify(control) + "\n");
  const ledger = createMemoryLedger();
  return { folder, file, ask, ledger, payments: choosePayments(settings, ledger) };
}

await test("a test server with a ledger can take a pretend payment", async () => {
  const payments = choosePayments({ QUESTING_SITE: "test" }, createMemoryLedger());
  const id = await payments.hold("job", 100);
  await payments.capture(id);
  await payments.payout(id, "worker");
  const paid = { id, cents: 100, state: "captured", paidTo: "worker" };
  assert.deepEqual(await payments.findHold("job"), paid);
});

await test("every server but a test one with a ledger refuses all payments", async (t) => {
  const { file, folder } = await setUpJourney(t);
  const held: Hold = { id: "hold:job", cents: 100, state: "held" };
  let isLedgerUsed = false;
  const ledger: Ledger = {
    change: () => {
      isLedgerUsed = true;
      return Promise.resolve(held);
    },
    round: () => {
      isLedgerUsed = true;
      return Promise.resolve("only");
    },
  };
  const refusals = {
    "no setting": choosePayments({}),
    "no setting, with a ledger": choosePayments({ QUESTING_PAYMENTS_FILE: file }, ledger),
    live: choosePayments({ QUESTING_SITE: "live", QUESTING_PAYMENTS_FILE: file }, ledger),
    "a near miss": choosePayments({ QUESTING_SITE: "Test" }, ledger),
    "an empty setting": choosePayments({ QUESTING_SITE: "" }, ledger),
    "test, with no ledger": choosePayments({ QUESTING_SITE: "test", QUESTING_PAYMENTS_FILE: file }),
  };
  const message = "There is no payments service on this server";
  for (const [name, payments] of Object.entries(refusals)) {
    const calls = {
      hold: () => payments.hold("job", 100),
      capture: () => payments.capture(held.id),
      release: () => payments.release(held.id),
      payout: () => payments.payout(held.id, "worker"),
      findHold: () => payments.findHold("job"),
      readHold: () => payments.readHold(held.id),
    };
    for (const [call, run] of Object.entries(calls)) {
      // The name is checked too, so it can never pass for a clear no.
      await assert.rejects(run(), { name: "Error", message }, `${name}: ${call}`);
    }
  }
  assert.equal(isLedgerUsed, false);
  assert.deepEqual(await readdir(folder), []);
});

await test("the pretend service itself refuses to start on any server but a test one", (t) => {
  t.after(() => (process.env.QUESTING_SITE = "test"));
  const refused = { message: "Pretend payments only work on a test site" };
  for (const site of ["live", "Test", ""]) {
    process.env.QUESTING_SITE = site;
    assert.throws(() => createTestPayments(createMemoryLedger()), refused, site);
    // Settings that say "test" don't help when the server itself isn't one.
    const settings = { QUESTING_SITE: "test" };
    assert.throws(() => choosePayments(settings, createMemoryLedger()), refused, site);
  }
  delete process.env.QUESTING_SITE;
  assert.throws(() => createTestPayments(createMemoryLedger()), refused);
});

await test("a journey's line makes one call fail, once", async (t) => {
  const { ask, payments } = await setUpJourney(t);
  await ask({ do: "decline_next", call: "hold" });
  await assert.rejects(payments.hold("first", 100), { reason: "declined" });
  const id = await payments.hold("second", 100);
  await ask({ do: "expire", hold: id });
  await assert.rejects(payments.capture(id), { reason: "expired" });
  await ask({ do: "go_down_next", call: "findHold" });
  await ask({ do: "repeat_error", key: "third" });
  await assert.rejects(payments.findHold("second"), /down/);
  await assert.rejects(payments.hold("third", 100), /saved an error/);
  await assert.rejects(payments.hold("third", 100), /saved an error/);
});

await test("calls made at once share out the lines, one each", async (t) => {
  const { ask, payments } = await setUpJourney(t);
  await ask({ do: "decline_next", call: "hold" });
  await ask({ do: "decline_next", call: "hold" });
  const holds = Array.from({ length: 10 }, (_, n) => payments.hold("job " + String(n), 100));
  const results = await Promise.allSettled(holds);
  assert.equal(results.filter(({ status }) => status === "rejected").length, 2);
});

await test("a half-written line waits for its end", async (t) => {
  const { file, payments } = await setUpJourney(t);
  const line = JSON.stringify({ do: "decline_next", call: "hold" });
  await appendFile(file, line.slice(0, 10));
  await payments.hold("first", 100);
  await appendFile(file, line.slice(10) + "\n");
  await assert.rejects(payments.hold("second", 100), { reason: "declined" });
});

await test("used lines that change or go fail every call, so new ones are never skipped", async (t) => {
  const line = (call: string) => JSON.stringify({ do: "decline_next", call }) + "\n";
  for (const text of [line("payout"), line("payout") + line("hold"), "", null]) {
    const { file, ledger, payments } = await setUpJourney(t);
    await appendFile(file, line("hold"));
    await assert.rejects(payments.hold("first", 100), { reason: "declined" });
    if (text === null) await rm(file);
    else await writeFile(file, text);
    await assert.rejects(payments.hold("second", 100), /controls were changed/);
    await assert.rejects(payments.findHold("second"), /controls were changed/);
    assert.equal(await ledger.change("hold:second", (hold) => hold), null);
  }
});

await test("a line it doesn't know fails every call, so a typo can't hide", async (t) => {
  const typos = [
    {},
    null,
    { do: "decline" },
    { do: "decline_next", call: "release" },
    { do: "lose_next_reply", call: "holds" },
    { do: "decline_next", call: ["hold"] },
    { do: "go_down_next", call: ["hold"] },
    { do: "lose_next_reply", call: ["hold"] },
    { do: "repeat_error" },
    { do: "repeat_error", key: 1 },
    { do: "repeat_error", call: "hold" },
    { do: "expire", hold: 1 },
    { do: "decline_next", call: "hold", key: "job" },
  ];
  // The last field would win, so this one would quietly decline a capture.
  const twice = '{"do":"decline_next","call":"hold","call":"capture"}';
  for (const line of [...typos.map((typo) => JSON.stringify(typo)), twice]) {
    const { file, ledger, payments } = await setUpJourney(t);
    await appendFile(file, line + "\n");
    await assert.rejects(payments.hold("job", 100), /not a payments control/);
    await assert.rejects(payments.findHold("job"), /not a payments control/);
    assert.equal(await ledger.change("hold:job", (hold) => hold), null);
  }
});
