// Adds, confirms and removes an email through the real entry point, on a real database, with fake emails.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";

import { withTestDatabase } from "../../../../tests/database.ts";
import { fakeServices } from "../../../../tests/services.ts";
import { answerAction } from "../../actions/answer.ts";
import { runJobs } from "../../jobs/run-jobs.ts";
import { closeAccount } from "../id/close-account.ts";
import { createFindPerson, startSession } from "../sessions.ts";
import { createStandingChanges } from "../standing/change-standing.ts";
import { createEmailActions } from "./change-email.ts";
import { createNumberActions, createNumberJobs } from "./change-number.ts";
import { createEmailJobs } from "./email-notices.ts";

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;

const first = "pat@example.com";
const second = "pat.new@example.com";
const numberKey = "a made-up key";

interface Answer {
  ok: boolean;
  code?: string;
  data?: unknown;
}

type Fixture = Parameters<Parameters<typeof withTestDatabase>[0]>[0];
type World = Awaited<ReturnType<typeof makeWorld>>;

/** Pat, from the fixture, is signed in and has no email yet. */
function emailTest(name: string, run: (world: World) => Promise<void>) {
  return test(name, (t) => withTestDatabase(async (fixture) => run(await makeWorld(fixture, t))));
}

async function makeWorld({ db, poster, worker }: Fixture, t: TestContext) {
  let now = new Date("2027-01-04T19:00:00Z").getTime();
  const clock = () => new Date(now);
  const logged: string[] = [];
  t.mock.method(console, "error", (line: string) => logged.push(line));
  const { services, offline, texts, emails } = fakeServices();
  const { sms, email } = services;
  const setup = {
    actions: {
      ...createNumberActions({ db, sms, clock, numberKey }),
      ...createEmailActions({ db, email, clock, publicUrl: "https://questing.test" }),
    },
    findPerson: createFindPerson(db, clock),
    db,
    clock,
  };
  const signIn = (accountId: string) =>
    db.$transaction(async (tx) => (await startSession(tx, accountId, clock())).sessionToken);
  const pat = await signIn(poster.id);

  async function send(name: string, input: object, token: string | null = pat): Promise<Answer> {
    const request = new Request(`https://questing.test/actions/${name}`, {
      method: "POST",
      body: JSON.stringify(input),
      headers: {
        "content-type": "application/json",
        ...(token !== null && { authorization: `Bearer ${token}` }),
      },
    });
    return (await (await answerAction(request, name, setup)).json()) as Answer;
  }
  /** What happened, in one word. */
  const outcome = async (name: string, input: object = {}, token: string | null = pat) => {
    const { ok, code } = await send(name, input, token);
    return ok ? "it worked" : code;
  };
  /** What comes after the # in the newest link. */
  const newestToken = () =>
    /https:\/\/questing\.test\/confirm-email#(\S+)/.exec(emails.at(-1)?.text ?? "")?.[1] ??
    assert.fail("No link was sent");
  // From any device, so no one is signed in.
  const open = (linkToken: string) => outcome("confirmEmail", { linkToken }, null);
  const add = async (address: string) => {
    assert.equal(await outcome("setEmail", { email: address }), "it worked");
    return newestToken();
  };
  const admin = await db.account.create({ data: { isAdmin: true } });
  return {
    db,
    send,
    outcome,
    signIn,
    emails,
    texts,
    offline,
    logged,
    clock,
    add,
    open,
    confirm: async (address: string) => {
      assert.equal(await open(await add(address)), "it worked");
    },
    patId: poster.id,
    samId: worker.id,
    closeByAdmin: async () => {
      const standing = createStandingChanges({
        db,
        clock,
        numberKey,
        endOpenPosts: () => Promise.resolve(),
      });
      const why = { adminId: admin.id, reason: "scamming", why: "Two people told us." } as const;
      assert.equal(await standing.close({ accountId: poster.id, ...why }), "done");
    },
    pass: (time: number) => {
      now += time;
    },
    runJobs: () =>
      runJobs({
        db,
        clock,
        kinds: {
          ...createNumberJobs({ db, sms, clock }),
          ...createEmailJobs({ db, email, clock }),
        },
      }),
    /** The emails that aren't links. */
    notices: () =>
      emails.filter(({ text }) => !text.includes("#")).map(({ to, subject }) => ({ to, subject })),
    load: async () => (await send("loadMyNumberAndEmail", {})).data,
  };
}

const phone = "+13075550101";
const changedNotice = "Your Questing email was changed";

await emailTest("an email counts once its link is opened, on any device", async (w) => {
  assert.deepEqual(await w.load(), { phone, email: null, unconfirmedEmail: null });
  const token = await w.add("  Pat@Example.com ");
  assert.equal(w.emails[0]?.to, first);
  const waiting = { address: first, linkExpiresAt: "2027-01-05T19:00:00.000Z" };
  assert.deepEqual(await w.load(), { phone, email: null, unconfirmedEmail: waiting });

  assert.equal(await w.open(token), "it worked");
  assert.equal(await w.open(token), "it worked", "A second tap gets the same answer");
  assert.deepEqual(await w.load(), { phone, email: first, unconfirmedEmail: null });
  await w.runJobs();
  assert.deepEqual(w.notices(), []);
});

await emailTest("the link's token is never saved", async (w) => {
  const token = await w.add(first);
  assert.ok(!JSON.stringify(await w.db.emailLink.findMany()).includes(token));
  assert.ok(!w.emails[0]?.key.includes(token));
});

await emailTest("only the newest link works, and only for a day", async (w) => {
  const old = await w.add(first);
  const newest = await w.add(first);
  assert.equal(await w.open(old), "link_expired");
  w.pass(day);
  assert.equal(await w.open(newest), "link_expired");
  assert.equal(await w.open("made-up"), "link_expired");
  const late = await w.add(first);
  w.pass(day - 1);
  assert.equal(await w.open(late), "it worked");
});

await emailTest(
  "the old email stays until the new one is confirmed, then it is told",
  async (w) => {
    await w.confirm(first);
    const token = await w.add(second);
    const waiting = { address: second, linkExpiresAt: "2027-01-05T19:00:00.000Z" };
    assert.deepEqual(await w.load(), { phone, email: first, unconfirmedEmail: waiting });

    assert.equal(await w.open(token), "it worked");
    assert.deepEqual(await w.load(), { phone, email: second, unconfirmedEmail: null });
    await w.runJobs();
    await w.runJobs();
    assert.deepEqual(w.notices(), [{ to: first, subject: changedNotice }]);
  },
);

await emailTest("typing the confirmed email again drops the one that waits", async (w) => {
  await w.confirm(first);
  const token = await w.add(second);
  assert.equal(await w.outcome("setEmail", { email: first }), "it worked");
  assert.equal(w.emails.length, 2, "It needs no link");
  assert.equal(await w.open(token), "link_expired");
  assert.deepEqual(await w.load(), { phone, email: first, unconfirmedEmail: null });
});

await emailTest("removing takes both away and tells only the confirmed one", async (w) => {
  const used = await w.add(first);
  assert.equal(await w.open(used), "it worked");
  const token = await w.add(second);
  assert.equal(await w.outcome("removeEmail"), "it worked");
  assert.equal(await w.outcome("removeEmail"), "it worked");
  assert.deepEqual(await w.load(), { phone, email: null, unconfirmedEmail: null });
  assert.equal(await w.open(token), "link_expired");
  assert.equal(await w.open(used), "link_expired", "An old link can't bring it back");
  await w.runJobs();
  assert.deepEqual(w.notices(), [{ to: first, subject: changedNotice }]);
});

await emailTest("an email that fails says so, and its link does nothing", async (w) => {
  w.offline.add("email");
  assert.equal(await w.outcome("setEmail", { email: first }), "email_not_sent");
  assert.deepEqual(await w.load(), { phone, email: null, unconfirmedEmail: null });
  assert.doesNotMatch(w.logged.join(), /pat/i);
  w.offline.clear();
  await w.confirm(first);
});

await emailTest("a server with no address of its own sends no link", async (w) => {
  const { services, emails } = fakeServices();
  const { setEmail } = createEmailActions({ db: w.db, email: services.email, clock: w.clock });
  assert.ok(setEmail);
  const request = new Request("https://questing.test/actions/setEmail", {
    method: "POST",
    body: JSON.stringify({ email: first }),
    headers: { "content-type": "application/json", authorization: "Bearer any" },
  });
  const findPerson = () => Promise.resolve({ accountId: w.patId, sessionId: w.patId });
  const setup = { actions: { setEmail }, findPerson, db: w.db, clock: w.clock };
  const answer = (await (await answerAction(request, "setEmail", setup)).json()) as Answer;
  assert.equal(answer.code, "email_not_sent");
  assert.deepEqual(emails, []);
});

await emailTest("neither one account nor one address gets many links", async (w) => {
  const sam = await w.signIn(w.samId);
  for (let sent = 0; sent < 5; sent += 1) await w.add(first);
  assert.equal(await w.outcome("setEmail", { email: second }), "too_many_tries");
  assert.equal(await w.outcome("setEmail", { email: first }, sam), "too_many_tries");
  assert.equal(await w.outcome("setEmail", { email: second }, sam), "it worked");
  assert.equal(await w.open(/#(\S+)/.exec(w.emails[4]?.text ?? "")?.[1] ?? ""), "it worked");
  w.pass(hour);
  for (let sent = 0; sent < 5; sent += 1) await w.add(second);
  w.pass(hour);
  assert.equal(await w.outcome("setEmail", { email: second }), "too_many_tries");
  w.pass(day);
  await w.add("pat.third@example.com");
});

await emailTest("only one plain address is taken", async (w) => {
  for (const email of ["pat", "a@example.com,b@example.com", "Pat <a@example.com>", "a@b.com\nx"]) {
    assert.equal(await w.outcome("setEmail", { email }), "bad_input");
  }
  assert.deepEqual(w.emails, []);
});

await emailTest("an account closed by an admin can still confirm an email", async (w) => {
  await w.closeByAdmin();
  await w.confirm(first);
  assert.deepEqual(await w.load(), { phone, email: first, unconfirmedEmail: null });
});

await emailTest(
  "a changed number is told to the confirmed email, never to a waiting one",
  async (w) => {
    const move = async (to: string) => {
      assert.equal(await w.outcome("requestNumberCode", { phone: to }), "it worked");
      const text = w.texts.at(-1);
      const code = text && "code" in text ? text.code : assert.fail("No code was texted");
      assert.equal(await w.outcome("changeNumber", { phone: to, code }), "it worked");
    };
    const token = await w.add(first);
    await move("+13075550110");
    await w.runJobs();
    assert.deepEqual(w.notices(), []);

    assert.equal(await w.open(token), "it worked");
    await move("+13075550111");
    // Whoever changed the number may take the email away too, before the notice goes out.
    assert.equal(await w.outcome("removeEmail"), "it worked");
    await w.runJobs();
    await w.runJobs();
    assert.deepEqual(
      w.notices().sort((a, b) => a.subject.localeCompare(b.subject)),
      [
        { to: first, subject: changedNotice },
        { to: first, subject: "Your Questing phone number was changed" },
      ],
    );
  },
);

await emailTest("a notice waits for email to work again, but not past a day", async (w) => {
  await w.confirm(first);
  await w.confirm(second);
  w.offline.add("email");
  await w.runJobs();
  w.offline.clear();
  w.pass(minute);
  await w.runJobs();
  assert.equal(w.notices().length, 1);

  assert.equal(await w.outcome("removeEmail"), "it worked");
  w.pass(23 * hour);
  await w.runJobs();
  assert.equal(w.notices().length, 1, "The service may have forgotten that it sent this one");
});

await emailTest(
  "a deleted account leaves no email behind, and its link does nothing",
  async (w) => {
    await w.confirm(first);
    const token = await w.add(second);
    await w.outcome("removeEmail");
    await closeAccount(w.db, w.patId, w.clock());
    assert.equal(await w.db.emailLink.count(), 0);
    assert.equal(await w.open(token), "link_expired");
    await w.runJobs();
    assert.deepEqual(w.notices(), []);
  },
);

await emailTest("old links are forgotten, but never the one behind the email", async (w) => {
  await w.confirm(first);
  await w.add(second);
  w.pass(7 * day);
  await w.runJobs();
  assert.equal(await w.db.emailLink.count(), 2, "The app can still say that the link ran out");
  w.pass(day);
  await w.runJobs();
  assert.deepEqual(
    (await w.db.emailLink.findMany()).map(({ address }) => address),
    [first],
  );
  assert.equal(await w.outcome("removeEmail"), "it worked");
  w.pass(day);
  await w.runJobs();
  assert.equal(await w.db.emailLink.count(), 0);
});
