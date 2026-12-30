// The pretend payments service moves each payment once, whatever fails, races or repeats.
// stand-in-saved.test.ts runs all of this again on the ledger that lasts.
import assert from "node:assert/strict";
import { Socket } from "node:net";
import { test } from "node:test";

import { newLedger } from "../../../../tests/payments-ledger.ts";
import { ServiceRefusal, type Hold, type RefusalReason } from "../slots.ts";
import { MaybeSaved, type Ledger } from "./ledger.ts";
import { createTestPayments, type PaymentControl } from "./stand-in.ts";

// The pretend payments refuse to start anywhere else.
process.env.QUESTING_SITE = "test";

/** Work on the slow hold takes longer, so calls on other holds overtake it. */
function setUp(slowHold?: string) {
  const controls: PaymentControl[] = [];
  const saves: Hold[] = [];
  const saved = newLedger();
  const ledger: Ledger = {
    ...saved,
    // Answers late, like a database, so calls made together overlap.
    change: async (id, change) => {
      await new Promise(setImmediate);
      if (id === slowHold) await new Promise(setImmediate);
      return saved.change(id, (before, round) => {
        const after = change(before, round);
        if (after && after !== before) saves.push(after);
        return after;
      });
    },
  };
  const payments = createTestPayments(ledger, () => controls.splice(0));
  /** Every change that was really made, in order. */
  const history = () =>
    saves.map((hold) =>
      hold.state === "captured" && hold.paidTo !== null ? "paid " + hold.paidTo : hold.state,
    );
  return { payments, controls, history };
}

function refusal(reason: RefusalReason) {
  return (error: unknown) => {
    assert.ok(error instanceof ServiceRefusal, String(error));
    assert.equal(error.reason, reason);
    return true;
  };
}

/** An error that says nothing about what happened. */
function unclear(error: unknown) {
  assert.ok(error instanceof Error && !(error instanceof ServiceRefusal), String(error));
  return true;
}

await test("a payment goes from hold to paid once, to the cent, and never leaves the computer", async (t) => {
  const connect = t.mock.method(Socket.prototype, "connect");
  const { payments, history } = setUp();
  for (const cents of [1, 1999, Number.MAX_SAFE_INTEGER]) {
    const id = await payments.hold("job " + String(cents), cents);
    await payments.capture(id);
    await payments.payout(id, "worker");
    const paid = { id, cents, state: "captured", paidTo: "worker" };
    assert.deepEqual(await payments.readHold(id), paid);
  }
  const once = ["held", "captured", "paid worker"];
  assert.deepEqual(history(), [...once, ...once, ...once]);
  assert.equal(connect.mock.callCount(), 0);
});

for (const failure of ["go_down_next", "lose_next_reply"] as const) {
  const when = failure === "go_down_next" ? "before" : "after";

  await test(`three errors ${when} each step still end with the work done once`, async () => {
    const { payments, controls, history } = setUp();
    async function failThreeTimes<T>(
      call: "hold" | "capture" | "payout" | "release",
      run: () => Promise<T>,
    ) {
      for (let n = 0; n < 3; n += 1) {
        controls.push({ do: failure, call });
        await assert.rejects(run(), unclear);
      }
      return run();
    }
    const id = await failThreeTimes("hold", () => payments.hold("job", 4000));
    await failThreeTimes("capture", () => payments.capture(id));
    await failThreeTimes("payout", () => payments.payout(id, "worker"));
    assert.deepEqual(history(), ["held", "captured", "paid worker"]);

    const other = await payments.hold("other", 100);
    await failThreeTimes("release", () => payments.release(other));
    assert.deepEqual(history().slice(3), ["held", "released"]);
  });
}

await test("after an unclear answer the lookup tells whether it happened", async () => {
  const { payments, controls } = setUp();
  controls.push({ do: "go_down_next", call: "hold" });
  await assert.rejects(payments.hold("job", 100), unclear);
  assert.equal(await payments.findHold("job"), null);
  controls.push({ do: "lose_next_reply", call: "hold" });
  await assert.rejects(payments.hold("job", 100), unclear);
  const hold = await payments.findHold("job");
  assert.equal(hold?.state, "held");
});

await test("a lookup that fails is unclear, never nothing", async () => {
  const { payments, controls } = setUp();
  const id = await payments.hold("job", 100);
  for (const action of ["go_down_next", "lose_next_reply"] as const) {
    controls.push({ do: action, call: "findHold" }, { do: action, call: "readHold" });
    await assert.rejects(payments.findHold("job"), unclear);
    await assert.rejects(payments.readHold(id), unclear);
  }
  assert.equal((await payments.findHold("job"))?.id, id);
});

await test("a lost no is unclear too, and the repeat gives the no", async () => {
  const { payments, controls } = setUp();
  controls.push({ do: "decline_next", call: "hold" }, { do: "lose_next_reply", call: "hold" });
  await assert.rejects(payments.hold("job", 100), unclear);
  await assert.rejects(payments.hold("job", 100), refusal("declined"));
});

await test("a declined hold stays declined for its key, and a new key can hold", async () => {
  const { payments, controls, history } = setUp();
  controls.push({ do: "decline_next", call: "hold" });
  await assert.rejects(payments.hold("job", 100), refusal("declined"));
  await assert.rejects(payments.hold("job", 100), refusal("declined"));
  const declined = await payments.findHold("job");
  assert.equal(declined?.state, "declined");
  await assert.rejects(payments.capture(declined.id), refusal("invalid"));
  await assert.rejects(payments.payout(declined.id, "worker"), refusal("invalid"));
  await payments.release(declined.id);
  await payments.hold("job again", 100);
  assert.deepEqual(history(), ["declined", "held"]);
});

await test("a declined capture or payout changes nothing and can be tried again", async () => {
  const { payments, controls, history } = setUp();
  const id = await payments.hold("job", 100);
  controls.push({ do: "decline_next", call: "capture" }, { do: "decline_next", call: "payout" });
  await assert.rejects(payments.capture(id), refusal("declined"));
  assert.deepEqual(history(), ["held"]);
  await payments.capture(id);
  await assert.rejects(payments.payout(id, "worker"), refusal("declined"));
  assert.deepEqual(history(), ["held", "captured"]);
  await payments.payout(id, "worker");
  assert.deepEqual(history(), ["held", "captured", "paid worker"]);
});

await test("a repeat of finished work is never declined, and the next new one is", async () => {
  const { payments, controls } = setUp();
  const id = await payments.hold("job", 100);
  controls.push({ do: "decline_next", call: "hold" });
  assert.equal(await payments.hold("job", 100), id);
  await assert.rejects(payments.hold("other", 100), refusal("declined"));
});

await test("a hold that ran out can't be captured, and letting it go is harmless", async () => {
  const { payments, controls, history } = setUp();
  const id = await payments.hold("job", 100);
  controls.push({ do: "expire", hold: id });
  await assert.rejects(payments.capture(id), refusal("expired"));
  await assert.rejects(payments.hold("job", 100), refusal("expired"));
  await assert.rejects(payments.payout(id, "worker"), refusal("invalid"));
  await payments.release(id);
  assert.deepEqual(history(), ["held", "expired"]);
});

await test("a payment that was taken can't run out", async () => {
  const { payments, controls } = setUp();
  const id = await payments.hold("job", 100);
  await payments.capture(id);
  controls.push({ do: "expire", hold: id });
  await payments.payout(id, "worker");
});

await test("ending a hold that isn't there fails every call, so a typo can't hide", async () => {
  const { payments, controls, history } = setUp();
  await payments.hold("job", 100);
  controls.push({ do: "expire", hold: "job" });
  for (let n = 0; n < 2; n += 1) {
    await assert.rejects(payments.capture("hold:job"), /no hold to end: job/);
    await assert.rejects(payments.findHold("job"), /no hold to end: job/);
  }
  assert.deepEqual(history(), ["held"]);
});

await test("a call made at the same moment waits until every control is in place", async () => {
  const { payments, controls, history } = setUp("hold:old");
  const old = await payments.hold("old", 190);
  const id = await payments.hold("job", 290);
  await payments.capture(id);
  const before = history();

  controls.push({ do: "expire", hold: old }, { do: "decline_next", call: "payout" });
  const [read, paid] = await Promise.allSettled([
    payments.readHold(old),
    payments.payout(id, "worker"),
  ]);
  assert.ok(read.status === "fulfilled" && paid.status === "rejected");
  assert.equal(read.value?.state, "expired");
  refusal("declined")(paid.reason);
  assert.deepEqual(history(), [...before, "expired"]);
  // The no is used up, so the next try pays.
  await payments.payout(id, "worker");
  assert.deepEqual(history(), [...before, "expired", "paid worker"]);
});

await test("a control added while a call is under way is left for the next call", async () => {
  const saved = newLedger();
  const controls: PaymentControl[] = [];
  const slow = Promise.withResolvers<undefined>();
  const started = Promise.withResolvers<undefined>();
  let isSlow = false;
  const ledger: Ledger = {
    ...saved,
    change: async (id, change) => {
      if (isSlow) {
        isSlow = false;
        started.resolve(undefined);
        await slow.promise;
      }
      return saved.change(id, change);
    },
  };
  const payments = createTestPayments(ledger, () => controls.splice(0));
  const first = await payments.hold("first", 100);
  const second = await payments.hold("second", 100);
  await payments.capture(first);
  await payments.capture(second);

  isSlow = true;
  const underWay = payments.payout(first, "worker");
  await started.promise;
  controls.push({ do: "decline_next", call: "payout" });
  const read = payments.readHold(second);
  // Long enough for the read to take the control, if it could overtake.
  await new Promise(setImmediate);
  slow.resolve(undefined);
  await underWay;
  await read;
  await assert.rejects(payments.payout(second, "worker"), refusal("declined"));
  await payments.payout(second, "worker");
});

await test("a mistake stops a call made at the same moment too", async () => {
  const { payments, controls, history } = setUp();
  const id = await payments.hold("job", 290);
  await payments.capture(id);
  controls.push({ do: "expire", hold: "typo" });
  const both = await Promise.allSettled([payments.readHold(id), payments.payout(id, "worker")]);
  for (const call of both) {
    assert.ok(call.status === "rejected");
    assert.match(String(call.reason), /no hold to end: typo/);
  }
  assert.deepEqual(history(), ["held", "captured"]);
});

await test("controls still count when the ledger fails while one is put in place", async () => {
  const saved = newLedger();
  const controls: PaymentControl[] = [];
  let isDown = false;
  const ledger: Ledger = {
    ...saved,
    change: async (id, change) => {
      if (isDown) throw new Error("ledger is down");
      return saved.change(id, change);
    },
  };
  const payments = createTestPayments(ledger, () => controls.splice(0));
  const old = await payments.hold("old", 190);
  const id = await payments.hold("job", 290);
  controls.push({ do: "expire", hold: old }, { do: "decline_next", call: "capture" });
  isDown = true;
  await assert.rejects(payments.capture(id), /ledger is down/);
  isDown = false;
  await assert.rejects(payments.capture(id), refusal("declined"));
  assert.equal((await payments.readHold(old))?.state, "expired");
});

await test("a control that a failing save got in the way of works on the next try", async () => {
  const saved = newLedger();
  const controls: PaymentControl[] = [];
  let failsNext = false;
  const ledger: Ledger = {
    ...saved,
    // Fails at the save, after the change was worked out, so nothing is saved.
    change: (id, change) =>
      saved.change(id, (before, round) => {
        const after = change(before, round);
        if (failsNext) {
          failsNext = false;
          throw new Error("save failed");
        }
        return after;
      }),
  };
  const payments = createTestPayments(ledger, () => controls.splice(0));

  controls.push({ do: "decline_next", call: "hold" });
  failsNext = true;
  await assert.rejects(payments.hold("job", 100), /save failed/);
  assert.equal(await payments.findHold("job"), null);
  await assert.rejects(payments.hold("job", 100), refusal("declined"));

  const id = await payments.hold("other", 100);
  controls.push({ do: "lose_next_reply", call: "capture" });
  failsNext = true;
  await assert.rejects(payments.capture(id), /save failed/);
  await assert.rejects(payments.capture(id), /got lost/);
  await payments.capture(id);
  assert.equal((await payments.readHold(id))?.state, "captured");
});

await test("a key that keeps failing holds nothing, and a second key makes one hold", async () => {
  const { payments, controls, history } = setUp();
  controls.push({ do: "repeat_error", key: "job" });
  for (let n = 0; n < 3; n += 1) await assert.rejects(payments.hold("job", 100), unclear);
  assert.equal(await payments.findHold("job"), null);
  await payments.hold("job-2", 100);
  assert.deepEqual(history(), ["held"]);
});

await test("the same call made many times at once does its work once", async () => {
  const { payments, history } = setUp();
  const many = <T>(run: () => Promise<T>) => Promise.all(Array.from({ length: 20 }, run));
  const ids = new Set(await many(() => payments.hold("job", 100)));
  const [id = ""] = ids;
  assert.equal(ids.size, 1);
  await many(() => payments.capture(id));
  await many(() => payments.payout(id, "worker"));
  assert.deepEqual(history(), ["held", "captured", "paid worker"]);
});

await test("when release and capture race, one wins and the other gets a clear no", async () => {
  for (const [first, second] of [
    ["release", "capture"],
    ["capture", "release"],
  ] as const) {
    const { payments, history } = setUp();
    const id = await payments.hold("job", 100);
    const [won, lost] = await Promise.allSettled([payments[first](id), payments[second](id)]);
    assert.equal(won.status, "fulfilled");
    assert.ok(lost.status === "rejected");
    const end = first === "release" ? "released" : "captured";
    refusal(end)(lost.reason);
    assert.deepEqual(history(), ["held", end]);
  }
});

await test("two workers racing for one payment never both get it", async () => {
  const { payments, history } = setUp();
  const id = await payments.hold("job", 100);
  await payments.capture(id);
  const [won, lost] = await Promise.allSettled([
    payments.payout(id, "first"),
    payments.payout(id, "second"),
  ]);
  assert.equal(won.status, "fulfilled");
  assert.ok(lost.status === "rejected");
  refusal("invalid")(lost.reason);
  assert.deepEqual(history(), ["held", "captured", "paid first"]);
});

await test("two amounts racing under one key make one hold", async () => {
  const { payments, history } = setUp();
  const [won, lost] = await Promise.allSettled([
    payments.hold("job", 100),
    payments.hold("job", 200),
  ]);
  assert.equal(won.status, "fulfilled");
  assert.ok(lost.status === "rejected");
  refusal("invalid")(lost.reason);
  assert.equal((await payments.findHold("job"))?.cents, 100);
  assert.deepEqual(history(), ["held"]);
});

await test("a late release of an old hold leaves its replacement alone", async () => {
  const { payments } = setUp();
  const old = await payments.hold("job", 100);
  await payments.release(old);
  const replacement = await payments.hold("job again", 100);
  await payments.release(old);
  assert.equal((await payments.readHold(replacement))?.state, "held");
});

await test("bad calls are refused before anything is saved", async () => {
  const { payments, history } = setUp();
  for (const cents of [0, -1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    await assert.rejects(payments.hold("job", cents), refusal("invalid"));
  }
  await assert.rejects(payments.hold(" ", 100), refusal("invalid"));
  for (const run of [
    () => payments.capture("missing"),
    () => payments.release("missing"),
    () => payments.payout("missing", "worker"),
  ]) {
    await assert.rejects(run(), refusal("invalid"));
  }
  assert.equal(await payments.readHold("missing"), null);
  assert.deepEqual(history(), []);

  const id = await payments.hold("job", 100);
  await assert.rejects(payments.payout(id, "worker"), refusal("invalid"));
  await payments.capture(id);
  await assert.rejects(payments.payout(id, " "), refusal("invalid"));
  assert.deepEqual(history(), ["held", "captured"]);
});

await test("a ledger whose rounds never match ends the call with a clear error, not a wait", async () => {
  const saved = newLedger();
  let tries = 0;
  let isMixedUp = true;
  const ledger: Ledger = {
    change: (id, change) => {
      if (isMixedUp) tries += 1;
      // Without a limit this would never end, so the test ends it.
      if (tries > 50) throw new Error("still trying");
      return saved.change(id, change);
    },
    duringRound: (work) =>
      isMixedUp ? work("another round " + String(tries)) : saved.duringRound(work),
  };
  const payments = createTestPayments(ledger);
  await assert.rejects(payments.hold("job", 100), /gave up after 5 tries, and nothing changed/);
  assert.equal(tries, 5);
  // It doesn't hold up the calls behind it.
  isMixedUp = false;
  assert.equal(await payments.findHold("job"), null);
  const id = await payments.hold("job", 100);
  assert.equal((await payments.readHold(id))?.state, "held");
});

for (const isSaved of [true, false]) {
  const outcome = isSaved ? "was saved is used up" : "wasn't saved waits for the next call";
  await test(`a control whose call can't say it was saved: one that ${outcome}`, async () => {
    const saved = newLedger();
    const controls: PaymentControl[] = [];
    let losesNext = false;
    let isDown = false;
    const wasSaved = () =>
      isDown ? Promise.reject(new Error("ledger is down")) : Promise.resolve(isSaved);
    const ledger: Ledger = {
      ...saved,
      change: async (id, change) => {
        if (!losesNext) return saved.change(id, change);
        losesNext = false;
        isDown = true;
        await (isSaved
          ? saved.change(id, change)
          : saved.duringRound(async (round) =>
              change(await saved.change(id, (hold) => hold), round),
            ));
        throw new MaybeSaved(wasSaved, new Error("connection lost"));
      },
    };
    const payments = createTestPayments(ledger, () => controls.splice(0));

    controls.push({ do: "decline_next", call: "hold" }, { do: "lose_next_reply", call: "hold" });
    losesNext = true;
    await assert.rejects(payments.hold("first", 100), MaybeSaved);
    // Nobody can say yet, so the next call can't go ahead, and asking doesn't use the controls up.
    await assert.rejects(payments.hold("second", 100), /ledger is down/);
    isDown = false;
    if (!isSaved) await assert.rejects(payments.hold("second", 100), /got lost/);
    assert.equal((await payments.findHold("first"))?.state, isSaved ? "declined" : undefined);
    const third = await payments.hold("third", 100);
    assert.equal((await payments.readHold(third))?.state, "held");
    assert.equal((await payments.findHold("second"))?.state, isSaved ? undefined : "declined");
  });
}
