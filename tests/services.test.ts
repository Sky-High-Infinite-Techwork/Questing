// Exercise the four provider slots without real deliveries or charges.
import assert from "node:assert/strict";
import { test } from "node:test";

import { fakeServices } from "./services.ts";

await test("concurrent retries make one hold and only one payout", async () => {
  const {
    services: { payments },
    payouts,
  } = fakeServices();
  const hold = () => payments.hold("job", 4000);
  const [id, retry] = await Promise.all([hold(), hold()]);
  assert.equal(retry, id);
  await payments.capture(id);
  await payments.capture(id);
  await assert.rejects(payments.payout(id, ""), /missing worker/);
  await payments.payout(id, "worker");
  await payments.payout(id, "worker");
  assert.deepEqual(payouts, [{ id, worker: "worker", cents: 4000 }]);
  await assert.rejects(payments.payout(id, "other"), /already paid/);
  await assert.rejects(payments.release(id), /captured/);
  assert.equal(payouts.length, 1);
});

await test("invalid amounts and conflicting retries cannot replace a hold", async () => {
  const {
    services: { payments },
  } = fakeServices();
  for (const cents of [0, -1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    await assert.rejects(payments.hold("job", cents), /cents/);
  }
  await assert.rejects(payments.hold("", 100), /key/);
  const id = await payments.hold("job", 100);
  await assert.rejects(payments.hold("job", 200), /amount/);
  assert.notEqual(await payments.hold("another", 100), id);
});

await test("only captured funds pay out and a release is final", async () => {
  const {
    services: { payments },
    payouts,
  } = fakeServices();
  await assert.rejects(payments.capture("missing"), /unknown/);
  const id = await payments.hold("job", 1200);
  await assert.rejects(payments.payout(id, "worker"), /captured/);
  await payments.release(id);
  await payments.release(id);
  await assert.rejects(payments.capture(id), /released/);
  await assert.rejects(payments.payout(id, "worker"), /captured/);
  assert.deepEqual(payouts, []);
});

await test("a hold retried after release rejects, and a new key starts a new hold", async () => {
  const {
    services: { payments },
    payouts,
  } = fakeServices();
  const first = await payments.hold("job", 1200);
  await payments.release(first);
  await assert.rejects(payments.hold("job", 1200), /released/);
  await assert.rejects(payments.capture(first), /released/);

  const second = await payments.hold("job again", 1200);
  assert.notEqual(second, first);
  await payments.capture(second);
  await payments.payout(second, "worker");
  assert.deepEqual(payouts, [{ id: second, worker: "worker", cents: 1200 }]);
});

await test("separate fixtures never share messages, identity results or holds", async () => {
  const a = fakeServices();
  const b = fakeServices();
  await a.services.sms.sendCode("phone", "sample");
  await a.services.push.send("person", "New offer");
  assert.deepEqual(a.texts, [{ phone: "phone", code: "sample" }]);
  assert.deepEqual(a.notifications, [{ person: "person", message: "New offer" }]);
  a.verified.add("person");
  assert.equal(await a.services.identity.check("person"), true);
  assert.equal(await a.services.identity.check("other"), false);
  assert.equal(await b.services.identity.check("person"), false);
  assert.deepEqual(b.texts, []);
  assert.deepEqual(b.notifications, []);
  const id = await a.services.payments.hold("job", 100);
  await assert.rejects(b.services.payments.capture(id), /unknown/);
});

await test("outages reject without effects and recovery allows a retry", async () => {
  const { services, offline, texts, notifications, payouts } = fakeServices();
  const id = await services.payments.hold("job", 100);
  await services.payments.capture(id);
  offline.add("payments").add("sms").add("push").add("identity");
  await assert.rejects(services.payments.payout(id, "worker"), /offline/);
  await assert.rejects(services.sms.sendCode("phone", "sample"), /offline/);
  await assert.rejects(services.push.send("person", "Hello"), /offline/);
  await assert.rejects(services.identity.check("person"), /offline/);
  assert.deepEqual([texts, notifications, payouts], [[], [], []]);
  offline.clear();
  await services.payments.payout(id, "worker");
  assert.equal(payouts.length, 1);
});
