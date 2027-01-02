// Changes a phone number through the real entry point, on a real database, with fake texts.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";

import { withTestDatabase } from "../../../../tests/database.ts";
import { fakeServices } from "../../../../tests/services.ts";
import { answerAction } from "../../actions/answer.ts";
import { runJobs } from "../../jobs/run-jobs.ts";
import { createAccountActions } from "../actions.ts";
import { closeAccount } from "../id/close-account.ts";
import { createOnboardingActions } from "../onboarding.ts";
import { createFindPerson, startSession } from "../sessions.ts";
import { createStandingChanges } from "../standing/change-standing.ts";
import { createNumberActions, createNumberJobs } from "./change-number.ts";

const minute = 60_000;
const day = 24 * 60 * minute;

const oldPhone = "+13075550101";
const samsPhone = "+13075550102";
const phone = "+13075550110";
const numberKey = "a made-up key";

interface Answer {
  ok: boolean;
  code?: string;
  data?: { sessionToken?: string; expiresAt?: string };
}

type Fixture = Parameters<Parameters<typeof withTestDatabase>[0]>[0];
type World = Awaited<ReturnType<typeof makeWorld>>;

/** Pat, from the fixture, is signed in and wants to move to the new phone. */
function numberTest(name: string, run: (world: World, t: TestContext) => Promise<void>) {
  return test(name, (t) => withTestDatabase(async (fixture) => run(await makeWorld(fixture), t)));
}

async function makeWorld({ db, poster, worker }: Fixture) {
  let now = new Date("2027-01-04T19:00:00Z").getTime();
  const clock = () => new Date(now);
  const { services, offline, texts } = fakeServices();
  const { sms } = services;
  const findPerson = createFindPerson(db, clock);
  /** What happens once the server has let someone in, right before their action runs. */
  const onceIn = { run: () => Promise.resolve<unknown>(undefined) };
  const setup = {
    actions: {
      ...createAccountActions({ db, sms, clock, numberKey }),
      ...createOnboardingActions(db),
      ...createNumberActions({ db, sms, clock, numberKey }),
    },
    findPerson: async (token: string) => {
      const person = await findPerson(token);
      await onceIn.run();
      return person;
    },
    db,
    clock,
  };
  const signIn = (accountId: string) =>
    db.$transaction(async (tx) => (await startSession(tx, accountId, clock())).sessionToken);
  const pat = await signIn(poster.id);

  async function send(name: string, input: object, token = pat): Promise<Answer> {
    const request = new Request(`https://questing.test/actions/${name}`, {
      method: "POST",
      body: JSON.stringify(input),
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    });
    return (await (await answerAction(request, name, setup)).json()) as Answer;
  }
  /** What happened, in one word. */
  const outcome = async (name: string, input: object, token = pat) => {
    const { ok, code } = await send(name, input, token);
    return ok ? "it worked" : code;
  };
  const newestCode = () => {
    const text = texts.at(-1);
    return text && "code" in text ? text.code : assert.fail("No code was texted");
  };
  const admin = await db.account.create({ data: { isAdmin: true } });
  const standing = createStandingChanges({
    db,
    clock,
    numberKey,
    endOpenPosts: () => Promise.resolve(),
  });
  return {
    db,
    onceIn,
    send,
    outcome,
    signIn,
    standing,
    texts,
    offline,
    clock,
    newestCode,
    wrongCode: () => (newestCode() === "000000" ? "000001" : "000000"),
    patId: poster.id,
    samId: worker.id,
    why: { adminId: admin.id, reason: "scamming", why: "Two people told us." } as const,
    pass: (time: number) => {
      now += time;
    },
    askForCode: async (to = phone) => {
      assert.equal(await outcome("requestNumberCode", { phone: to }), "it worked");
      return newestCode();
    },
    runJobs: () => runJobs({ db, clock, kinds: createNumberJobs({ db, sms, clock }) }),
    notices: () => texts.filter((text) => "words" in text),
    patsPhone: async () =>
      (await db.profile.findUniqueOrThrow({ where: { accountId: poster.id } })).phone,
  };
}

await numberTest("the number changes with the code, and the old one is told once", async (w) => {
  const otherPhone = await w.signIn(w.patId);
  const asked = await w.send("requestNumberCode", { phone: "(307) 555-0110" });
  assert.deepEqual(asked, { ok: true, data: { expiresAt: "2027-01-04T19:10:00.000Z" } });
  assert.equal(w.texts[0]?.phone, phone);
  assert.equal(await w.patsPhone(), oldPhone, "Nothing changes before the code matches");

  const change = { phone, code: w.newestCode() };
  assert.equal(await w.outcome("changeNumber", change), "it worked");
  assert.equal(await w.patsPhone(), phone);
  assert.equal(await w.outcome("changeNumber", change), "it worked", "A lost answer is safe");

  await w.runJobs();
  await w.runJobs();
  const [notice, ...more] = w.notices();
  assert.deepEqual(more, []);
  assert.equal(notice?.phone, oldPhone);
  assert.match(notice.words, /contact Questing support/);
  assert.doesNotMatch(notice.words, /Pat|\d|http/, "A stranger may have the old number now");

  assert.equal(await w.outcome("loadMyAccount", {}, otherPhone), "it worked");
  assert.equal(await w.outcome("requestLogInCode", { phone: oldPhone }), "unknown_number");
  assert.equal(await w.outcome("requestLogInCode", { phone }), "it worked");
  assert.equal(await w.outcome("logIn", { phone, code: w.newestCode() }), "it worked");
});

await numberTest("a login code sent before the change opens nothing after it", async (w) => {
  await w.send("requestLogInCode", { phone: oldPhone });
  const logIn = { phone: oldPhone, code: w.newestCode() };
  assert.equal(await w.outcome("changeNumber", { phone, code: await w.askForCode() }), "it worked");
  assert.equal(await w.outcome("logIn", logIn), "unknown_number");
});

await numberTest("their own number and a taken one are refused before any text", async (w) => {
  assert.equal(await w.outcome("requestNumberCode", { phone: oldPhone }), "same_number");
  assert.equal(await w.outcome("requestNumberCode", { phone: samsPhone }), "number_taken");
  assert.deepEqual(w.texts, []);
});

await numberTest("a number someone took after the code was sent stays theirs", async (w) => {
  const code = await w.askForCode();
  await w.db.profile.update({ where: { accountId: w.samId }, data: { phone } });
  assert.equal(await w.outcome("changeNumber", { phone, code }), "number_taken");
  assert.equal(await w.patsPhone(), oldPhone);
});

await numberTest("wrong codes are counted, and the fifth ends the code", async (w) => {
  const code = await w.askForCode();
  for (let tries = 0; tries < 5; tries += 1) {
    const wrong = { phone, code: w.wrongCode() };
    assert.equal(await w.outcome("changeNumber", wrong), "wrong_code");
  }
  assert.equal(await w.outcome("changeNumber", { phone, code }), "code_expired");
  const late = await w.askForCode();
  w.pass(10 * minute);
  assert.equal(await w.outcome("changeNumber", { phone, code: late }), "code_expired");
  assert.equal(await w.patsPhone(), oldPhone);
});

await numberTest("a code does only what it was sent for", async (w) => {
  const rowan = { firstName: "Rowan", lastName: "Hale", phone };
  const code = await w.askForCode();
  assert.equal(await w.outcome("signUp", { ...rowan, code }), "code_expired");
  const sam = await w.signIn(w.samId);
  assert.equal(await w.outcome("changeNumber", { phone, code }, sam), "code_expired");

  await w.db.loginCode.deleteMany();
  await w.send("requestSignUpCode", rowan);
  const signUpCode = w.newestCode();
  assert.equal(await w.outcome("changeNumber", { phone, code: signUpCode }), "code_expired");
  assert.equal(await w.patsPhone(), oldPhone);
});

await numberTest("one account can't text many numbers", async (w) => {
  for (let last = 110; last < 115; last += 1) await w.askForCode(`+13075550${String(last)}`);
  const another = { phone: "+13075550115" };
  assert.equal(await w.outcome("requestNumberCode", another), "too_many_tries");
  const sam = await w.signIn(w.samId);
  assert.equal(await w.outcome("requestNumberCode", another, sam), "it worked");
});

await numberTest("a text that fails says so and doesn't count", async (w) => {
  w.offline.add("sms");
  for (let tries = 0; tries < 6; tries += 1) {
    assert.equal(await w.outcome("requestNumberCode", { phone }), "text_not_sent");
  }
  w.offline.clear();
  await w.askForCode();
});

await numberTest("the old number is still told when texts are down for a while", async (w) => {
  await w.send("changeNumber", { phone, code: await w.askForCode() });
  w.offline.add("sms");
  await w.runJobs();
  assert.deepEqual(w.notices(), []);
  assert.equal(await w.patsPhone(), phone);
  w.offline.clear();
  w.pass(minute);
  await w.runJobs();
  assert.equal(w.notices().length, 1);
});

await numberTest("a closed number is refused, but only after the right code", async (w) => {
  await w.db.profile.update({ where: { accountId: w.samId }, data: { phone } });
  assert.equal(await w.standing.close({ accountId: w.samId, ...w.why }), "done");
  await closeAccount(w.db, w.samId, w.clock());

  const code = await w.askForCode();
  assert.equal(await w.outcome("changeNumber", { phone, code: w.wrongCode() }), "wrong_code");
  assert.equal(await w.outcome("changeNumber", { phone, code }), "number_closed");
  assert.equal(await w.patsPhone(), oldPhone);
});

await numberTest("a paused person can change their number, a closed one can't", async (w) => {
  assert.equal(await w.standing.pause({ accountId: w.patId, ...w.why }), "done");
  assert.equal(await w.outcome("changeNumber", { phone, code: await w.askForCode() }), "it worked");
  assert.equal(await w.standing.close({ accountId: w.patId, ...w.why }), "done");
  const again = { phone: "+13075550111" };
  assert.equal(await w.outcome("requestNumberCode", again), "account_closed");
  assert.equal(await w.outcome("changeNumber", { ...again, code: "123456" }), "account_closed");
});

await numberTest("an account that closes right before its turn keeps its number", async (w) => {
  const code = await w.askForCode();
  w.onceIn.run = () => w.standing.close({ accountId: w.patId, ...w.why });
  assert.equal(await w.outcome("changeNumber", { phone, code }), "account_closed");
  assert.equal(await w.patsPhone(), oldPhone);
  assert.equal(await w.db.numberChange.count(), 0);
});

await numberTest("the place on the waitlist moves to the new number", async (w) => {
  assert.equal(await w.outcome("joinWaitlist", { town: "Jackson" }), "it worked");
  assert.equal(await w.outcome("changeNumber", { phone, code: await w.askForCode() }), "it worked");
  const waiting = await w.db.waitlistEntry.findMany({ select: { phone: true, town: true } });
  assert.deepEqual(waiting, [{ phone, town: "Jackson" }]);
});

await numberTest("a deleted account leaves neither number behind", async (w) => {
  await w.send("changeNumber", { phone, code: await w.askForCode() });
  await w.askForCode("+13075550111");
  await closeAccount(w.db, w.patId, w.clock());
  assert.equal(await w.db.numberChange.count(), 0);
  assert.equal(await w.db.loginCode.count(), 0);
  await w.runJobs();
  assert.deepEqual(w.notices(), []);
});

await numberTest("an old number is forgotten after 30 days", async (w) => {
  await w.send("changeNumber", { phone, code: await w.askForCode() });
  w.pass(30 * day - 1);
  await w.runJobs();
  assert.equal(await w.db.numberChange.count(), 1);
  w.pass(day);
  await w.runJobs();
  assert.equal(await w.db.numberChange.count(), 0);
});
