// Signs people up and in through the real entry point, on a real database, with fake texts.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";

import * as settings from "@questing/shared/actions/settings";

import { withTestDatabase } from "../../../tests/database.ts";
import { fakeServices } from "../../../tests/services.ts";
import { answerAction } from "../actions/answer.ts";
import { registerActions } from "../actions/handlers.ts";
import { createAccountActions } from "./actions.ts";
import { makeCode, takeTurn } from "./codes.ts";
import { createFindPerson } from "./sessions.ts";

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;

const rowan = { firstName: "Rowan", lastName: "Hale", phone: "+13075550110" };
/** The fixture already gives this person an account. */
const pat = { phone: "+13075550101" };

interface Answer {
  ok: boolean;
  code?: string;
  data?: { accountId?: string; sessionToken?: string; endKey?: string; expiresAt?: string };
}

type World = ReturnType<typeof makeWorld>;

function accountsTest(name: string, run: (world: World, t: TestContext) => Promise<void>) {
  return test(name, (t) => withTestDatabase(async ({ db }) => run(makeWorld(db), t)));
}

type Database = Parameters<Parameters<typeof withTestDatabase>[0]>[0]["db"];

function makeWorld(db: Database) {
  let now = new Date("2027-01-04T19:00:00Z").getTime();
  const clock = () => new Date(now);
  const { services, offline, texts } = fakeServices();
  const setup = {
    actions: {
      ...createAccountActions({ db, sms: services.sms, clock }),
      // Any action for signed-in people shows who the server thinks is asking.
      ...registerActions(settings, {
        updateProfile: {
          who: "signed_in",
          kind: "safe",
          run: (_input, { accountId }) => Promise.resolve({ ok: true, data: { accountId } }),
        },
      }),
    },
    findPerson: createFindPerson(db, clock),
    db,
    clock,
  };

  async function send(name: string, input: object, token?: string): Promise<Answer> {
    const request = new Request(`https://questing.test/actions/${name}`, {
      method: "POST",
      body: JSON.stringify(input),
      headers: {
        "content-type": "application/json",
        ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
      },
    });
    return (await (await answerAction(request, name, setup)).json()) as Answer;
  }

  const newestCode = () => {
    const text = texts.at(-1);
    return text && "code" in text ? text.code : assert.fail("No code was texted");
  };
  return {
    db,
    send,
    texts,
    offline,
    newestCode,
    wrongCode: () => (newestCode() === "000000" ? "000001" : "000000"),
    pass: (time: number) => {
      now += time;
    },
    isSignedIn: async (token = "") => (await send("updateProfile", {}, token)).ok,
    signUp: async () => {
      await send("requestSignUpCode", rowan);
      return (await send("signUp", { ...rowan, code: newestCode() })).data ?? assert.fail();
    },
  };
}

await accountsTest("a new person signs up with a texted code and is signed in", async (world) => {
  const asked = await world.send("requestSignUpCode", { ...rowan, phone: "(307) 555-0110" });
  assert.deepEqual(asked, { ok: true, data: { expiresAt: "2027-01-04T19:10:00.000Z" } });
  assert.equal(world.texts.length, 1);
  assert.equal(world.texts[0]?.phone, rowan.phone);
  assert.match(world.newestCode(), /^\d{6}$/);
  assert.equal(await world.db.profile.count({ where: { phone: rowan.phone } }), 0);

  const { ok, data } = await world.send("signUp", { ...rowan, code: world.newestCode() });
  assert.equal(ok, true);
  const profile = await world.db.profile.findUniqueOrThrow({ where: { phone: rowan.phone } });
  assert.equal(profile.accountId, data?.accountId);
  assert.equal(profile.firstName, "Rowan");
  assert.equal(profile.lastName, "Hale");
  assert.equal(await world.isSignedIn(data?.sessionToken), true);
});

await accountsTest("a person logs in on a second phone and both stay signed in", async (world) => {
  const first = await world.signUp();
  world.pass(minute);
  assert.equal((await world.send("requestLogInCode", { phone: rowan.phone })).ok, true);
  const code = world.newestCode();
  const { data: second } = await world.send("logIn", { phone: rowan.phone, code });
  assert.equal(second?.accountId, first.accountId);
  assert.notEqual(second?.sessionToken, first.sessionToken);
  assert.equal(await world.isSignedIn(first.sessionToken), true);
  assert.equal(await world.isSignedIn(second?.sessionToken), true);
});

await accountsTest("codes go only to the right kind of number", async (world) => {
  const taken = await world.send("requestSignUpCode", { ...rowan, ...pat });
  assert.equal(taken.code, "number_taken");
  const unknown = await world.send("requestLogInCode", { phone: rowan.phone });
  assert.equal(unknown.code, "unknown_number");
  assert.deepEqual(world.texts, []);
});

await accountsTest("a sign-up code does not log in a number with no account", async (world) => {
  await world.send("requestSignUpCode", rowan);
  const answer = await world.send("logIn", { phone: rowan.phone, code: world.newestCode() });
  assert.equal(answer.code, "unknown_number");
  assert.equal(await world.db.session.count(), 0);
});

await accountsTest("five wrong tries end a code, even for the right one", async (world) => {
  await world.send("requestSignUpCode", rowan);
  for (let tried = 0; tried < 5; tried += 1) {
    const answer = await world.send("signUp", { ...rowan, code: world.wrongCode() });
    assert.equal(answer.code, "wrong_code");
  }
  const right = await world.send("signUp", { ...rowan, code: world.newestCode() });
  assert.equal(right.code, "code_expired");
  assert.equal(await world.db.profile.count({ where: { phone: rowan.phone } }), 0);
});

await accountsTest("wrong tries sent all at once are all counted", async (world) => {
  await world.send("requestSignUpCode", rowan);
  const guess = { ...rowan, code: world.wrongCode() };
  const answers = await Promise.all(Array.from({ length: 8 }, () => world.send("signUp", guess)));
  assert.equal(answers.filter(({ code }) => code === "wrong_code").length, 5);
  assert.equal(answers.filter(({ code }) => code === "code_expired").length, 3);
});

await accountsTest("a code ends after 10 minutes, or when a newer one is sent", async (world) => {
  await world.send("requestSignUpCode", rowan);
  const old = world.newestCode();
  world.pass(10 * minute);
  assert.equal((await world.send("signUp", { ...rowan, code: old })).code, "code_expired");

  await world.send("requestSignUpCode", rowan);
  const replaced = world.newestCode();
  world.pass(minute);
  await world.send("requestSignUpCode", rowan);
  if (world.newestCode() !== replaced) {
    assert.equal((await world.send("signUp", { ...rowan, code: replaced })).code, "wrong_code");
  }
  assert.equal((await world.send("signUp", { ...rowan, code: world.newestCode() })).ok, true);
});

await accountsTest("a code works only for the number it was sent to", async (world) => {
  await world.send("requestSignUpCode", rowan);
  const other = { ...rowan, phone: "+13075550111", code: world.newestCode() };
  assert.equal((await world.send("signUp", other)).code, "code_expired");
});

await accountsTest(
  "a repeated sign-up signs in to the same account for 2 minutes",
  async (world) => {
    const { accountId } = await world.signUp();
    const again = { ...rowan, code: world.newestCode() };
    world.pass(minute);
    const repeat = await world.send("signUp", again);
    assert.equal(repeat.data?.accountId, accountId);
    assert.equal(await world.isSignedIn(repeat.data?.sessionToken), true);
    world.pass(minute);
    assert.equal((await world.send("signUp", again)).code, "code_expired");
  },
);

await accountsTest("two sign-ups at the same moment make one account", async (world) => {
  await world.send("requestSignUpCode", rowan);
  const sent = { ...rowan, code: world.newestCode() };
  const answers = await Promise.all([world.send("signUp", sent), world.send("signUp", sent)]);
  assert.equal(answers[0].ok && answers[1].ok, true);
  assert.equal(answers[0].data?.accountId, answers[1].data?.accountId);
});

await accountsTest("a number gets 5 codes an hour and 10 a day", async (world) => {
  const ask = () => world.send("requestLogInCode", pat);
  for (let sent = 0; sent < 5; sent += 1) assert.equal((await ask()).ok, true);
  assert.equal((await ask()).code, "too_many_tries");
  assert.equal((await world.send("requestSignUpCode", rowan)).ok, true);

  world.pass(hour);
  for (let sent = 0; sent < 5; sent += 1) assert.equal((await ask()).ok, true);
  world.pass(hour);
  assert.equal((await ask()).code, "too_many_tries");
  assert.equal(world.texts.length, 11);

  world.pass(day);
  assert.equal((await ask()).ok, true);
  assert.equal(await world.db.loginCode.count(), 1);
});

await accountsTest("codes asked for all at once stay inside the limit", async ({ db }) => {
  const ask = () => takeTurn(db, pat.phone, (tx) => makeCode(tx, pat.phone, new Date()));
  const made = await Promise.all(Array.from({ length: 8 }, ask));
  assert.equal(made.filter((code) => code !== null).length, 5);
});

await accountsTest(
  "a text that fails says so, does not count, and logs no number",
  async (world, t) => {
    const log = t.mock.method(console, "error", () => undefined);
    world.offline.add("sms");
    for (let tried = 0; tried < 6; tried += 1) {
      assert.equal((await world.send("requestLogInCode", pat)).code, "text_not_sent");
    }
    assert.equal(await world.db.loginCode.count(), 0);
    assert.doesNotMatch(JSON.stringify(log.mock.calls), /555/);
    world.offline.clear();
    assert.equal((await world.send("requestLogInCode", pat)).ok, true);
  },
);

await accountsTest(
  "the database never holds a code, a token or an end key as it was sent",
  async (world) => {
    const { sessionToken, endKey } = await world.signUp();
    const stored = JSON.stringify([
      await world.db.loginCode.findMany({ select: { codeHash: true } }),
      await world.db.session.findMany(),
    ]);
    assert.equal(stored.includes(world.newestCode()), false);
    for (const secret of [sessionToken, endKey]) {
      assert.ok(secret);
      assert.equal(stored.includes(secret), false);
    }
  },
);

await accountsTest(
  "a sign-in lasts while it is used, and ends after 90 days unused",
  async (world) => {
    const { sessionToken } = await world.signUp();
    for (const used of [89, 89]) {
      world.pass(used * day);
      assert.equal(await world.isSignedIn(sessionToken), true);
    }
    world.pass(90 * day);
    assert.equal(await world.isSignedIn(sessionToken), false);
  },
);

await accountsTest("a deleted account and a made-up token are not signed in", async (world) => {
  const { accountId = "", sessionToken } = await world.signUp();
  assert.equal(await world.isSignedIn("made-up"), false);
  await world.db.account.update({ where: { id: accountId }, data: { deletedAt: new Date() } });
  assert.equal(await world.isSignedIn(sessionToken), false);
});

await accountsTest("a log-in waits for a database that answers slowly", async (world) => {
  await world.send("requestLogInCode", pat);
  const code = world.newestCode();
  // The test database has one connection, so this keeps the log-in waiting for its turn.
  const busy = world.db.$transaction((tx) => tx.$queryRaw`SELECT pg_sleep(3)::text`);
  const [answer] = await Promise.all([world.send("logIn", { ...pat, code }), busy]);
  assert.equal(answer.ok, true);
});

await accountsTest("one slow answer from the database does not undo a turn", async (world) => {
  const slow = takeTurn(world.db, pat.phone, async (tx) => {
    await tx.$queryRaw`SELECT pg_sleep(6)::text`;
    return makeCode(tx, pat.phone, new Date());
  });
  assert.notEqual(await slow, null);
});

await accountsTest(
  "a slur as a name is stopped before a text, unless it is real",
  async (world) => {
    const { db, send, texts, newestCode } = world;
    const slur = { ...rowan, lastName: "Wetback" };
    assert.equal((await send("requestSignUpCode", slur)).code, "name_not_allowed");
    assert.equal(texts.length, 0);

    // The app asks with one name and signs up with another. The code still works after the no.
    await send("requestSignUpCode", rowan);
    const code = newestCode();
    assert.equal((await send("signUp", { ...slur, code })).code, "name_not_allowed");
    assert.equal(await db.contentCheck.count(), 0);

    const real = { ...slur, nameIsReal: true };
    world.pass(minute);
    assert.equal((await send("requestSignUpCode", real)).ok, true);
    const { ok, data } = await send("signUp", { ...real, code: newestCode() });
    assert.equal(ok, true);
    const look = await db.contentCheck.findFirstOrThrow();
    assert.deepEqual(
      [look.accountId, look.place, look.answer, look.letUp],
      [data?.accountId, "name", "no", null],
    );
    assert.ok(look.askedAt);
    assert.deepEqual(look.words, [
      { field: "firstName", text: "Rowan" },
      { field: "lastName", text: "Wetback" },
    ]);
  },
);

await accountsTest("an odd name signs up like any other, and an admin looks", async (world) => {
  const { db, send, newestCode } = world;
  const odd = { ...rowan, firstName: "Fuck" };
  await send("requestSignUpCode", odd);
  assert.equal((await send("signUp", { ...odd, code: newestCode() })).ok, true);
  const { answer, askedAt } = await db.contentCheck.findFirstOrThrow();
  assert.deepEqual([answer, askedAt], ["not_sure", null]);
});
