// Pauses, closes and opens accounts on a real database, and sends what the person can through the
// real entry point.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { globSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { actionHeaders } from "@questing/shared/action";
import * as accounts from "@questing/shared/actions/accounts";
import * as settings from "@questing/shared/actions/settings";
import { worksWhenClosed } from "@questing/shared/standing";

import { withTestDatabase } from "../../../../tests/database.ts";
import { fakeServices } from "../../../../tests/services.ts";
import { answerAction } from "../../actions/answer.ts";
import { registerActions, type RegisteredActions } from "../../actions/handlers.ts";
import { createAccountActions } from "../actions.ts";
import { closeAccount } from "../id/close-account.ts";
import { createOnboardingActions } from "../onboarding.ts";
import { createFindPerson, startSession } from "../sessions.ts";
import { createStandingActions } from "./actions.ts";
import { createStandingChanges } from "./change-standing.ts";
import { readStanding, refuseWhenPaused } from "./refuse-when-paused.ts";

const start = "2027-01-04T19:00:00.000Z";
const numberKey = "a made-up key";
const pat = { firstName: "Pat", lastName: "Test", phone: "+13075550101" };
const why = "Two people told us the same thing.";
const mySide = "I was in the hospital that week.";

type Fixture = Parameters<Parameters<typeof withTestDatabase>[0]>[0];
type World = Awaited<ReturnType<typeof makeWorld>>;

interface Answer {
  ok: boolean;
  code?: string;
  message?: string;
  data?: Record<string, unknown>;
}

/** Pat, from the fixture, is signed in on one phone. There are two admins. */
function standingTest(name: string, run: (world: World) => Promise<void>) {
  return test(name, () => withTestDatabase(async (fixture) => run(await makeWorld(fixture))));
}

async function makeWorld({ db, poster, worker, port }: Fixture) {
  const clock = () => new Date(start);
  const { services, texts } = fakeServices();
  const ended: string[] = [];
  const changes = createStandingChanges({
    db,
    clock,
    numberKey,
    endOpenPosts: (_tx, posterId, because) => {
      ended.push(`${posterId} ${because}`);
      return Promise.resolve();
    },
  });
  const actions: RegisteredActions = {
    ...createAccountActions({ db, sms: services.sms, clock, numberKey }),
    ...createOnboardingActions(db),
    ...createStandingActions(db),
    ...registerActions(settings, {
      addTool: {
        who: "signed_in",
        kind: "write",
        run: (input) => Promise.resolve({ ok: true, data: input }),
      },
    }),
  };
  const setup = { actions, findPerson: createFindPerson(db, clock), db, clock };
  const { sessionToken } = await db.$transaction((tx) => startSession(tx, poster.id, clock()));

  async function send(
    name: string,
    input: object = {},
    { token = sessionToken, requestId = randomUUID(), using = actions } = {},
  ): Promise<Answer> {
    const request = new Request(`https://questing.test/actions/${name}`, {
      method: "POST",
      body: JSON.stringify(input),
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
        [actionHeaders.requestId]: requestId,
        [actionHeaders.happenedAt]: start,
      },
    });
    const answer = await answerAction(request, name, { ...setup, actions: using });
    return (await answer.json()) as Answer;
  }

  const admin = async () =>
    (await db.account.create({ data: { isAdmin: true }, select: { id: true } })).id;
  const adminId = await admin();
  const who = { accountId: poster.id, adminId };
  const reasons = { reason: "scamming", why } as const;
  return {
    db,
    port,
    send,
    ended,
    changes,
    clock,
    who,
    otherAdmin: { ...who, adminId: await admin() },
    samId: worker.id,
    pause: (by = who) => changes.pause({ ...by, ...reasons }),
    close: (by = who) => changes.close({ ...by, ...reasons }),
    refusal: (accountId = poster.id) => db.$transaction((tx) => refuseWhenPaused(tx, accountId)),
    standing: () => readStanding(db, poster.id),
    codeFor: async (action: "requestSignUpCode" | "requestLogInCode") => {
      assert.equal((await send(action, pat)).ok, true);
      const text = texts.at(-1);
      return text && "code" in text ? text.code : assert.fail("No code was texted");
    },
  };
}

await standingTest("a paused or closed person is refused until it is lifted", async (w) => {
  await w.db.waitlistEntry.create({ data: { phone: pat.phone, town: "Denver" } });
  assert.equal(await w.refusal(), null);
  assert.equal(await w.pause(), "done");
  assert.equal((await w.refusal())?.code, "account_paused");
  assert.equal(await w.refusal(w.samId), null);
  assert.deepEqual(w.ended, [], "A paused person's posts stay up");
  assert.equal(await w.db.waitlistEntry.count(), 1, "A pause keeps their place");

  assert.equal(await w.close(), "done");
  assert.equal((await w.refusal())?.code, "account_closed");
  assert.deepEqual(w.ended, [`${w.who.accountId} account_closed`]);
  assert.equal(await w.db.waitlistEntry.count(), 0);
  const { numberMark } = await w.db.standing.findFirstOrThrow();
  assert.ok(
    numberMark && !numberMark.includes(pat.phone.slice(-7)),
    "The number itself is not kept",
  );

  assert.equal(await w.changes.open(w.who), "done");
  assert.equal(await w.refusal(), null);
  assert.equal((await w.db.standing.findFirstOrThrow()).numberMark, null);
  assert.equal(await w.changes.open(w.who), "already");
});

await standingTest("a paused person is refused, told why, and tells their side once", async (w) => {
  assert.equal(await w.refusal(), null);
  assert.deepEqual((await w.send("loadMyStanding")).data, { standing: "fine" });
  assert.equal((await w.send("loadMyAccount")).data?.standing, "fine");
  assert.equal((await w.send("tellYourSide", { words: mySide })).code, "not_paused");

  assert.equal(await w.pause(), "done");
  assert.equal((await w.refusal())?.code, "account_paused");
  assert.equal(await w.refusal(w.samId), null);
  assert.equal((await w.send("loadMyAccount")).data?.standing, "paused");
  assert.equal((await w.send("addTool", { name: "Rake" })).ok, true, "The rest keeps working");

  assert.deepEqual((await w.send("tellYourSide", { words: mySide })).data, { sentAt: start });
  assert.equal((await w.send("tellYourSide", { words: "Another try at it" })).code, "already_sent");
  assert.equal((await w.send("appealClosing", { words: mySide })).code, "not_closed");
  assert.deepEqual((await w.send("loadMyStanding")).data, {
    standing: "paused",
    reason: "scamming",
    why,
    pausedAt: start,
    side: { words: mySide, sentAt: start },
  });
  assert.deepEqual(w.ended, [], "A paused person's posts stay up");

  assert.equal(await w.changes.open(w.who), "done");
  assert.equal(await w.refusal(), null);
  assert.equal(await w.changes.open(w.who), "already");
});

await standingTest("a closed person stays signed in and appeals once", async (w) => {
  assert.equal((await w.send("joinWaitlist", { town: "Denver" })).ok, true);
  await w.pause();
  assert.equal(await w.db.waitlistEntry.count(), 1, "A pause keeps their place");
  assert.equal(await w.close(), "done");
  assert.equal(await w.db.waitlistEntry.count(), 0);
  assert.deepEqual(w.ended, [`${w.who.accountId} account_closed`]);
  assert.equal((await w.refusal())?.code, "account_closed");
  assert.equal((await w.send("loadMyAccount")).data?.standing, "closed");
  assert.equal((await w.send("tellYourSide", { words: mySide })).code, "account_closed");

  assert.deepEqual((await w.send("appealClosing", { words: mySide })).data, { sentAt: start });
  assert.equal((await w.send("appealClosing", { words: mySide })).code, "already_appealed");
  assert.deepEqual((await w.send("loadMyStanding")).data, {
    standing: "closed",
    reason: "scamming",
    why,
    closedAt: start,
    appeal: { words: mySide, sentAt: start, decidedAt: null },
  });

  assert.equal(await w.changes.open(w.who), "not_allowed", "A different admin decides an appeal");
  assert.equal(await w.standing(), "closed");
  assert.equal(await w.changes.open(w.otherAdmin), "done");
  assert.equal((await w.send("addTool", { name: "Rake" })).ok, true);
  const { appealAdminId, numberMark } = await w.db.standing.findFirstOrThrow();
  assert.deepEqual([appealAdminId, numberMark], [w.otherAdmin.adminId, null]);
});

await standingTest("a closed account is refused every action but the listed ones", async (w) => {
  const files = globSync("*.ts", {
    cwd: fileURLToPath(new URL("../../../../shared/actions/", import.meta.url)),
  }).filter((file) => !file.endsWith(".test.ts"));
  const names: string[] = [];
  for (const file of files) {
    const contracts = (await import(`@questing/shared/actions/${file.slice(0, -3)}`)) as object;
    for (const [name, contract] of Object.entries(contracts)) {
      if (typeof contract === "object" && contract !== null && "failures" in contract)
        names.push(name);
    }
  }
  assert.ok(names.length > 60, "This found the contracts");
  // Every action takes anything and works, so only the closed account can be why one is refused.
  const easy = (kind: "read" | "write", name: string): RegisteredActions => {
    const run = () => Promise.resolve({ ok: true, data: { name: "Rake" } } as const);
    const { addTool } = registerActions(settings, { addTool: { who: "signed_in", kind, run } });
    return { [name]: addTool ?? assert.fail() };
  };
  await w.close();
  const working: string[] = [];
  for (const name of names) {
    for (const kind of ["read", "write"] as const) {
      const answer = await w.send(name, { name: "Rake" }, { using: easy(kind, name) });
      if (answer.ok) working.push(name);
      else assert.equal(answer.code, "account_closed", name);
    }
  }
  assert.deepEqual([...new Set(working)].sort(), [...worksWhenClosed].sort());
});

await standingTest("what went through before the closing still says so", async (w) => {
  const requestId = randomUUID();
  const rake = { name: "Rake" };
  assert.equal((await w.send("addTool", rake, { requestId })).ok, true);
  await w.close();
  assert.equal((await w.send("addTool", rake, { requestId })).ok, true);

  const late = randomUUID();
  assert.equal((await w.send("addTool", rake, { requestId: late })).code, "account_closed");
  await w.changes.open(w.who);
  assert.equal((await w.send("addTool", rake, { requestId: late })).ok, true, "It was not stored");
});

await standingTest("a paused admin and an admin who took part decide nothing", async (w) => {
  const { accountId, adminId } = w.who;
  await w.pause(w.otherAdmin);
  await w.close();
  await w.send("appealClosing", { words: mySide });
  assert.equal(await w.changes.open(w.otherAdmin), "not_allowed", "This admin paused it");

  const third = await w.db.account.create({ data: { isAdmin: true }, select: { id: true } });
  const pausedAdmin = await w.db.standing.create({
    data: {
      accountId: third.id,
      pausedAt: w.clock(),
      pausedById: adminId,
      pauseReason: "scamming",
      pauseWhy: why,
    },
  });
  const byThird = { accountId, adminId: third.id };
  assert.equal(await w.changes.open(byThird), "not_allowed", "This admin is paused");
  await w.db.standing.delete({ where: { id: pausedAdmin.id } });
  assert.equal(await w.changes.open(byThird), "done");
});

await standingTest("only an admin changes a standing, and never their own", async (w) => {
  const { accountId, adminId } = w.who;
  assert.equal(await w.pause({ accountId, adminId: w.samId }), "not_allowed");
  assert.equal(await w.close({ accountId: adminId, adminId }), "not_allowed");
  assert.equal(await w.pause({ accountId: randomUUID(), adminId }), "no_account");
  assert.equal(await w.pause({ accountId: w.otherAdmin.adminId, adminId }), "no_account");
  assert.equal(await w.db.standing.count(), 0);

  await w.close();
  assert.equal(await w.close(), "already");
  assert.equal(await w.pause(), "already");
  assert.equal(await w.changes.open({ accountId, adminId: w.samId }), "not_allowed");
  assert.equal(w.ended.length, 1);
});

await standingTest("the reason has words, and not too many", async (w) => {
  for (const bad of ["  ", "a".repeat(1001)]) {
    const change = { ...w.who, reason: "scamming", why: bad } as const;
    await assert.rejects(w.changes.pause(change));
    await assert.rejects(w.changes.close(change));
  }
  assert.equal(await w.standing(), "fine");
  assert.deepEqual(w.ended, []);
});

await standingTest("the server command pauses, closes and opens an account", async (w) => {
  const { accountId, adminId } = w.who;
  const command = fileURLToPath(new URL("./command.ts", import.meta.url));
  const run = async (...words: string[]) => {
    const env = {
      ...process.env,
      DATABASE_URL: `postgresql://postgres@127.0.0.1:${String(w.port)}/postgres`,
      QUESTING_NUMBER_KEY: numberKey,
    };
    const args = [command, ...words, "--account", accountId, "--admin", adminId];
    const { stdout } = await promisify(execFile)(process.execPath, args, { env });
    return stdout.trim();
  };
  const because = ["--reason", "scamming", "--why", why];
  assert.equal(await run("pause", ...because), "Done.");
  assert.equal(await w.standing(), "paused");
  assert.equal(await run("close", ...because), "Done.");
  assert.equal(await w.standing(), "closed");
  await assert.rejects(run("close", ...because), /already/);
  assert.equal(await run("open"), "Done.");
  await assert.rejects(run("pause", "--reason", "scamming"));
  await assert.rejects(run("delete"), /Say pause, close or open/);
  assert.equal(await w.standing(), "fine");
});

await standingTest(
  "the number of a closed account opens that account, never a new one",
  async (w) => {
    await w.close();
    const code = await w.codeFor("requestLogInCode");
    const { data } = await w.send("logIn", { phone: pat.phone, code });
    assert.equal(data?.accountId, w.who.accountId);
    const token = String(data.sessionToken);
    assert.equal((await w.send("loadMyStanding", {}, { token })).data?.standing, "closed");

    await w.db.session.deleteMany();
    await w.db.loginCode.deleteMany();
    await w.db.profile.delete({ where: { accountId: w.who.accountId } });
    await w.db.account.update({ where: { id: w.who.accountId }, data: { deletedAt: w.clock() } });
    const people = await w.db.account.count();
    const newCode = await w.codeFor("requestSignUpCode");
    const wrong = newCode === "000000" ? "000001" : "000000";
    assert.equal((await w.send("signUp", { ...pat, code: wrong })).code, "wrong_code");
    assert.equal((await w.send("signUp", { ...pat, code: newCode })).code, "number_closed");
    assert.equal(await w.db.account.count(), people);

    const saved = JSON.stringify(await w.db.standing.findMany());
    assert.ok(!saved.includes(pat.phone.slice(-7)), "The number itself is not kept");

    const keyless = createAccountActions({
      db: w.db,
      sms: fakeServices().services.sms,
      clock: w.clock,
    });
    const lost = await w.send("signUp", { ...pat, code: newCode }, { using: keyless });
    assert.equal(lost.code, "server_error", "A lost key never lets a closed number in");
  },
);

await standingTest("closing for being under 18 leaves no mark and no words", async (w) => {
  await w.pause();
  await w.send("tellYourSide", { words: mySide });
  await closeAccount(w.db, w.who.accountId, w.clock());
  assert.equal(await w.db.standing.count(), 0);
  const code = await w.codeFor("requestSignUpCode");
  assert.equal((await w.send("signUp", { ...pat, code })).ok, true);
});

await test("a closed person can still ask for their data", () => {
  assert.ok(worksWhenClosed.includes("requestDataExport"));
  const names = [...Object.keys(accounts), ...Object.keys(settings)];
  assert.deepEqual(
    names.filter((name) => /email/i.test(name)),
    [],
    "The data goes to an email, so an action that adds or confirms one belongs in worksWhenClosed",
  );
});
