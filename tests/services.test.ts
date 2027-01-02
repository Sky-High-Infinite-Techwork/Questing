// Exercise the provider slots without real deliveries or charges.
import assert from "node:assert/strict";
import { test } from "node:test";

import type { ServiceTown } from "@questing/shared/service-area";

import { ServiceRefusal, type RefusalReason } from "../server/src/services/slots.ts";
import { fakeServices } from "./services.ts";

/** Checks for a clear no with this reason, not an error that leaves the outcome unclear. */
function refusal(reason: RefusalReason) {
  return (error: unknown) => {
    assert.ok(error instanceof ServiceRefusal);
    assert.equal(error.reason, reason);
    return true;
  };
}

/** The outage itself, which must never look like a clear no. */
function outage(error: unknown) {
  assert.ok(error instanceof Error);
  assert.match(error.message, /offline/);
  assert.ok(!(error instanceof ServiceRefusal), "an outage is unclear, not a clear no");
  return true;
}

await test("making the pretend services leaves the process's own site setting alone", () => {
  const before = process.env.QUESTING_SITE;
  try {
    for (const site of ["live", undefined]) {
      if (site === undefined) delete process.env.QUESTING_SITE;
      else process.env.QUESTING_SITE = site;
      fakeServices();
      assert.equal(process.env.QUESTING_SITE, site);
    }
  } finally {
    if (before !== undefined) process.env.QUESTING_SITE = before;
  }
});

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

await test("a lookup by key or id follows a hold to its end and changes nothing", async () => {
  const {
    services: { payments },
    payouts,
  } = fakeServices();
  assert.equal(await payments.findHold("job"), null);
  assert.equal(await payments.readHold("missing"), null);
  const id = await payments.hold("job", 1200);
  async function assertHold(expected: object) {
    assert.deepEqual(await payments.findHold("job"), { id, cents: 1200, ...expected });
    assert.deepEqual(await payments.readHold(id), { id, cents: 1200, ...expected });
  }
  await assertHold({ state: "held" });
  await payments.capture(id);
  await assertHold({ state: "captured", paidTo: null });
  assert.equal(await payments.hold("job", 1200), id);
  await assertHold({ state: "captured", paidTo: null });
  await payments.payout(id, "worker");
  await assertHold({ state: "captured", paidTo: "worker" });
  assert.equal(payouts.length, 1);

  const other = await payments.hold("other", 100);
  await payments.release(other);
  assert.deepEqual(await payments.findHold("other"), { id: other, cents: 100, state: "released" });
  assert.equal(await payments.findHold("third"), null);
});

await test("changing what a lookup gave back can't pay a second worker", async () => {
  const {
    services: { payments },
    payouts,
  } = fakeServices();
  const id = await payments.hold("job", 1200);
  await payments.capture(id);
  await payments.payout(id, "worker");
  const paid = { id, cents: 1200, state: "captured", paidTo: "worker" };

  for (const look of [() => payments.findHold("job"), () => payments.readHold(id)]) {
    const hold = await look();
    assert.ok(hold);
    Object.assign(hold, { cents: 1, paidTo: null });
    assert.deepEqual(await look(), paid);
    await assert.rejects(payments.payout(id, "other"), refusal("invalid"));
  }
  assert.deepEqual(payouts, [{ id, worker: "worker", cents: 1200 }]);
});

await test("a clear no gives its reason and changes nothing", async () => {
  const {
    services: { payments },
    payouts,
  } = fakeServices();
  const held = await payments.hold("held", 100);
  const released = await payments.hold("released", 100);
  await payments.release(released);
  const captured = await payments.hold("captured", 100);
  await payments.capture(captured);
  const readAll = () => Promise.all([held, released, captured].map((id) => payments.readHold(id)));
  const before = await readAll();

  await assert.rejects(payments.hold(" ", 100), refusal("invalid"));
  await assert.rejects(payments.hold("new", 0.5), refusal("invalid"));
  await assert.rejects(payments.hold("held", 200), refusal("invalid"));
  await assert.rejects(payments.hold("released", 100), refusal("released"));
  await assert.rejects(payments.capture(released), refusal("released"));
  await assert.rejects(payments.capture("missing"), refusal("invalid"));
  await assert.rejects(payments.release(captured), refusal("captured"));
  await assert.rejects(payments.release("missing"), refusal("invalid"));
  await assert.rejects(payments.payout(held, "worker"), refusal("invalid"));
  await assert.rejects(payments.payout(captured, " "), refusal("invalid"));
  assert.equal(await payments.findHold("new"), null);
  assert.deepEqual(await readAll(), before);
  assert.deepEqual(payouts, []);

  await payments.payout(captured, "worker");
  await assert.rejects(payments.payout(captured, "other"), refusal("invalid"));
  assert.equal(payouts.length, 1);
});

await test("an ID check is opened again until it ends, always on a fresh page", async () => {
  const {
    services: { identity },
    idChecks,
  } = fakeServices();
  const [first, twice] = await Promise.all([
    identity.openPage("person"),
    identity.openPage("person"),
  ]);
  assert.deepEqual(twice.check, first.check);
  assert.notEqual(twice.pageUrl, first.pageUrl);
  assert.deepEqual(await identity.newestCheck("person"), {
    check: first.check,
    result: "photos_missing",
  });

  const held = idChecks.get(first.check.id);
  assert.ok(held);
  held.result = "check_failed";
  assert.equal((await identity.newestCheck("person"))?.result, "check_failed");
  assert.deepEqual((await identity.openPage("person")).check, first.check);

  held.isEnded = true;
  const [next, nextTwice] = await Promise.all([
    identity.openPage("person"),
    identity.openPage("person"),
  ]);
  assert.notDeepEqual(next.check, first.check);
  assert.deepEqual(nextTwice.check, next.check);
  assert.deepEqual(await identity.newestCheck("person"), {
    check: next.check,
    result: "photos_missing",
  });

  const heldNext = idChecks.get(next.check.id);
  assert.ok(heldNext);
  heldNext.isEnded = true;
  const { check: third } = await identity.openPage("person");
  assert.equal(new Set([first.check.id, next.check.id, third.id]).size, 3);
});

await test("an ID check belongs to one person, and has no page while running or once decided", async () => {
  const {
    services: { identity },
    idChecks,
  } = fakeServices();
  const { check } = await identity.openPage("person");
  assert.notDeepEqual((await identity.openPage("other")).check, check);
  await assert.rejects(identity.openPage(""), /missing person/);
  await assert.rejects(identity.newestCheck(""), /missing person/);
  assert.equal(await identity.newestCheck("stranger"), null);
  const held = idChecks.get(check.id);
  assert.ok(held);
  for (const result of ["still_checking", "passed", "under_18"] as const) {
    for (const isEnded of [false, true]) {
      Object.assign(held, { result, isEnded });
      await assert.rejects(identity.openPage("person"), /can't be reopened/, result);
      assert.deepEqual(await identity.newestCheck("person"), { check, result });
      assert.equal((await identity.newestCheck("other"))?.result, "photos_missing");
    }
  }
});

await test("forgetting a person deletes all their ID checks and nobody else's", async () => {
  const {
    services: { identity },
    offline,
    idChecks,
  } = fakeServices();
  const { check: first } = await identity.openPage("person");
  const { check: other } = await identity.openPage("other");
  const held = idChecks.get(first.id);
  assert.ok(held);
  held.isEnded = true;
  await identity.openPage("person");
  assert.equal(idChecks.size, 3);

  offline.add("identity");
  await assert.rejects(identity.forget("person"), /offline/);
  assert.equal(idChecks.size, 3);
  offline.clear();
  await identity.forget("person");
  assert.deepEqual([...idChecks.keys()], [other.id]);
  await identity.forget("person");
  assert.deepEqual([...idChecks.keys()], [other.id]);
  await assert.rejects(identity.forget(""), /missing person/);
  assert.equal(await identity.newestCheck("person"), null);
});

await test("one key sends one email, however often it is repeated", async () => {
  const {
    services: { email },
    emails,
  } = fakeServices();
  const message = { to: "person@example.com", subject: "Your copy", text: "Here is the link." };
  await Promise.all([email.send("copy", message), email.send("copy", { ...message })]);
  assert.deepEqual(emails, [{ key: "copy", ...message }]);

  for (const change of [{ to: "other@example.com" }, { subject: "New" }, { text: "New" }]) {
    await assert.rejects(email.send("copy", { ...message, ...change }), refusal("invalid"));
  }
  await assert.rejects(email.send(" ", message), refusal("invalid"));
  // The same rules as the test server, so a mistake in a feature shows in its own tests.
  for (const mistake of [{ to: " " }, { subject: "" }, { text: "\n" }, { subject: "New\nline" }]) {
    await assert.rejects(email.send("new", { ...message, ...mistake }), refusal("invalid"));
  }
  assert.equal(emails.length, 1);

  const again = { ...message };
  const sending = email.send("copy again", again);
  again.text = "Changed after the call";
  await sending;
  assert.deepEqual(emails[1], { key: "copy again", ...message });
  assert.deepEqual(
    emails.map(({ key }) => key),
    ["copy", "copy again"],
  );
});

await test("a town has the test server's weather until a test sets it", async () => {
  const { services, weather } = fakeServices();
  weather.set("Afton", "snow");
  assert.equal(await services.weather.now("Afton"), "snow");
  assert.equal(await services.weather.now("Alpine"), "cloudy");
  await assert.rejects(services.weather.now("Jackson" as ServiceTown), /unknown town/);
  weather.set("Afton", "rain");
  assert.equal(await services.weather.now("Afton"), "rain");
});

await test("separate fixtures never share messages, weather, ID checks or holds", async () => {
  const a = fakeServices();
  const b = fakeServices();
  await a.services.sms.sendCode("phone", "sample");
  await a.services.push.send("person", "New offer");
  await a.services.email.send("key", { to: "person@example.com", subject: "Hi", text: "Hello" });
  a.weather.set("Afton", "snow");
  assert.deepEqual(a.texts, [{ phone: "phone", code: "sample" }]);
  assert.deepEqual(a.notifications, [{ person: "person", message: "New offer" }]);
  await a.services.identity.openPage("person");
  assert.equal((await a.services.identity.newestCheck("person"))?.result, "photos_missing");
  assert.equal(await b.services.identity.newestCheck("person"), null);
  assert.deepEqual(b.texts, []);
  assert.deepEqual(b.notifications, []);
  assert.deepEqual(b.emails, []);
  assert.equal(await b.services.weather.now("Afton"), "clear");
  const id = await a.services.payments.hold("job", 100);
  await assert.rejects(b.services.payments.capture(id), /unknown/);
});

await test("outages reject without effects and recovery allows a retry", async () => {
  const { services, offline, idChecks, texts, notifications, emails, payouts } = fakeServices();
  const id = await services.payments.hold("job", 100);
  await services.payments.capture(id);
  offline.add("payments").add("sms").add("push").add("email").add("weather").add("identity");
  await assert.rejects(services.payments.payout(id, "worker"), outage);
  await assert.rejects(services.payments.findHold("job"), outage);
  await assert.rejects(services.payments.readHold(id), outage);
  await assert.rejects(services.sms.sendCode("phone", "sample"), /offline/);
  await assert.rejects(services.sms.sendNotice("phone", "Hello"), /offline/);
  await assert.rejects(services.push.send("person", "Hello"), /offline/);
  const message = { to: "person@example.com", subject: "Hi", text: "Hello" };
  await assert.rejects(services.email.send("key", message), outage);
  await assert.rejects(services.weather.now("Afton"), outage);
  await assert.rejects(services.identity.openPage("person"), /offline/);
  await assert.rejects(services.identity.newestCheck("person"), /offline/);
  assert.equal(idChecks.size, 0);
  assert.deepEqual([texts, notifications, emails, payouts], [[], [], [], []]);
  offline.clear();
  await services.email.send("key", message);
  assert.deepEqual(emails, [{ key: "key", ...message }]);
  await services.payments.payout(id, "worker");
  assert.equal(payouts.length, 1);
});

await test("a test can set what the check finds, take it offline, and see what it was asked", async () => {
  const {
    services: { moderation: slot },
    moderation,
    offline,
  } = fakeServices();
  moderation.words = { threat: 0.9 };
  assert.equal((await slot.scoreWords("words")).threat, 0.9);
  assert.equal((await slot.scorePhoto(new Uint8Array([1]))).sexual, 0);
  assert.deepEqual(moderation.asked, ["words", new Uint8Array([1])]);
  offline.add("moderation");
  await assert.rejects(slot.scoreWords("words"), outage);
  moderation.leavesOurServer = true;
  assert.equal(slot.leavesOurServer, true);
});
