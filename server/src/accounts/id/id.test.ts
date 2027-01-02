// Runs the ID check through the real entry point, on a real database, with a fake provider.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test, type TestContext } from "node:test";

import { withTestDatabase } from "../../../../tests/database.ts";
import { fakeServices } from "../../../../tests/services.ts";
import type { IdCheckResult } from "../../services/slots.ts";
import { answerAction } from "../../actions/answer.ts";
import { refuseWithoutId } from "../../actions/id-check.ts";
import { createAccountActions } from "../actions.ts";
import { createFindPerson, startSession } from "../sessions.ts";
import { createIdActions } from "./actions.ts";

const start = new Date("2027-01-04T19:00:00Z");
const phone = "+13075550101";

interface Answer {
  ok: boolean;
  code?: string;
  message?: string;
  data?: { checkUrl?: string; verifiedAt?: string; accountId?: string };
}

type Fixture = Parameters<Parameters<typeof withTestDatabase>[0]>[0];
type World = Awaited<ReturnType<typeof makeWorld>>;

/** Pat, from the fixture, is signed in on one phone and has not checked their ID. */
function idTest(name: string, run: (world: World, t: TestContext) => Promise<void>) {
  return test(name, (t) => withTestDatabase(async (fixture) => run(await makeWorld(fixture), t)));
}

async function makeWorld({ db, poster, worker }: Fixture) {
  let now = start.getTime();
  const clock = () => new Date(now);
  const { services, offline, idChecks, texts } = fakeServices();
  const setup = {
    actions: {
      ...createAccountActions({ db, sms: services.sms, clock }),
      ...createIdActions({ db, identity: services.identity, clock }),
    },
    findPerson: createFindPerson(db, clock),
    db,
    clock,
  };
  const signIn = (accountId: string) =>
    db.$transaction(async (tx) => (await startSession(tx, accountId, clock())).sessionToken);
  const pat = await signIn(poster.id);

  async function send(name: string, input: object = {}, token = pat): Promise<Answer> {
    const request = new Request(`https://questing.test/actions/${name}`, {
      method: "POST",
      body: JSON.stringify(input),
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    });
    return (await (await answerAction(request, name, setup)).json()) as Answer;
  }

  const newestCheck = () => [...idChecks.values()].at(-1) ?? assert.fail("No check was started");
  return {
    db,
    send,
    signIn,
    identity: services.identity,
    offline,
    idChecks,
    texts,
    newestCheck,
    patId: poster.id,
    samId: worker.id,
    pass: (minutes: number) => {
      now += minutes * 60_000;
    },
    /** Pat opens the page, and the provider comes to this result. */
    usePage: async (result: IdCheckResult) => {
      assert.equal((await send("startIdCheck")).ok, true);
      newestCheck().result = result;
    },
    profile: () => db.profile.findUniqueOrThrow({ where: { accountId: poster.id } }),
  };
}

await idTest("a started check is saved, and does not count as verified", async (world) => {
  const { ok, data } = await world.send("startIdCheck");
  assert.equal(ok, true);
  assert.match(data?.checkUrl ?? "", /^https:/);
  const { idVerifiedAt, idProvider, idProviderRef } = await world.profile();
  assert.deepEqual([idVerifiedAt, idProvider], [null, "fake"]);
  assert.deepEqual([...world.idChecks.keys()], [idProviderRef]);
  assert.equal(world.newestCheck().person, world.patId);
});

await idTest("passing saves the date once, for that person only", async (world) => {
  await world.usePage("passed");
  world.pass(5);
  const answer = { ok: true, data: { verifiedAt: "2027-01-04T19:05:00.000Z" } };
  assert.deepEqual(await world.send("finishIdCheck"), answer);
  world.pass(60);
  assert.deepEqual(await world.send("finishIdCheck"), answer);
  assert.equal((await world.send("startIdCheck")).code, "already_verified");
  assert.equal((await world.profile()).idProviderRef, [...world.idChecks.keys()][0]);
  const sam = await world.db.profile.findUniqueOrThrow({ where: { accountId: world.samId } });
  assert.deepEqual([sam.idVerifiedAt, sam.idProviderRef], [null, null]);
});

await idTest(
  "someone who passed and closed the app is verified by starting again",
  async (world) => {
    await world.usePage("passed");
    assert.equal((await world.send("startIdCheck")).code, "already_verified");
    assert.deepEqual((await world.profile()).idVerifiedAt, start);
  },
);

await idTest("each unfinished check says why, and is never saved as verified", async (world) => {
  assert.equal((await world.send("finishIdCheck")).code, "not_started");
  for (const result of ["photos_missing", "still_checking", "check_failed"] as const) {
    if (world.idChecks.size === 0) await world.send("startIdCheck");
    world.newestCheck().result = result;
    assert.equal((await world.send("finishIdCheck")).code, result);
    assert.equal((await world.profile()).idVerifiedAt, null, result);
  }
});

await idTest("actions that need an ID are refused until the check has passed", async (world) => {
  const refusal = (accountId: string) =>
    world.db.$transaction((tx) => refuseWithoutId(tx, accountId));
  assert.equal((await refusal(world.patId))?.code, "id_not_verified");
  await world.usePage("passed");
  assert.equal((await refusal(world.patId))?.code, "id_not_verified");
  await world.send("finishIdCheck");
  assert.equal(await refusal(world.patId), null);
  assert.equal((await refusal(world.samId))?.code, "id_not_verified");
});

await idTest("a check that is still running is not started over", async (world) => {
  await world.usePage("still_checking");
  assert.equal((await world.send("startIdCheck")).code, "still_checking");
  assert.equal(world.idChecks.size, 1);
});

await idTest("trying again reopens the same check on a fresh page", async (world) => {
  const first = await world.send("startIdCheck");
  for (const result of ["photos_missing", "check_failed"] as const) {
    world.newestCheck().result = result;
    const again = await world.send("startIdCheck");
    assert.equal(again.ok, true);
    assert.notEqual(again.data?.checkUrl, first.data?.checkUrl);
    assert.equal(world.idChecks.size, 1);
  }
});

await idTest(
  "when the provider ended a check, the new one is saved and can pass",
  async (world) => {
    await world.send("startIdCheck");
    world.newestCheck().isEnded = true;
    await world.usePage("passed");
    assert.equal(world.idChecks.size, 2);
    assert.equal((await world.send("finishIdCheck")).ok, true);
    assert.equal((await world.profile()).idProviderRef, [...world.idChecks.keys()][1]);
  },
);

await idTest("an old saved reference can't hide the check that passed", async (world) => {
  await world.usePage("passed");
  const data = { idProviderRef: "an older check" };
  await world.db.profile.update({ where: { accountId: world.patId }, data });
  assert.equal((await world.send("finishIdCheck")).ok, true);
  assert.equal((await world.profile()).idProviderRef, [...world.idChecks.keys()][0]);
});

await idTest(
  "when the provider can't be reached, nothing changes and a retry works",
  async (world, t) => {
    const log = t.mock.method(console, "error", () => undefined);
    world.offline.add("identity");
    assert.equal((await world.send("startIdCheck")).code, "provider_unavailable");
    assert.equal((await world.profile()).idProviderRef, null);
    world.offline.clear();
    await world.usePage("passed");
    world.offline.add("identity");
    assert.equal((await world.send("startIdCheck")).code, "provider_unavailable");
    assert.equal((await world.send("finishIdCheck")).code, "provider_unavailable");
    assert.equal((await world.profile()).idVerifiedAt, null);
    assert.equal(log.mock.callCount(), 3);
    world.offline.clear();
    assert.equal((await world.send("finishIdCheck")).ok, true);
  },
);

for (const action of ["startIdCheck", "finishIdCheck"]) {
  await idTest(
    `under 18 closes the account and signs out every phone: ${action}`,
    async (world) => {
      const otherPhone = await world.signIn(world.patId);
      const sam = await world.signIn(world.samId);
      await world.usePage("under_18");
      await world.db.waitlistEntry.create({ data: { phone, town: "Jackson" } });
      // What they typed can still be in a saved answer.
      const request = { accountId: world.patId, requestId: randomUUID(), answer: { ok: true } };
      await world.db.actionRequest.create({ data: request });
      await world.send("requestLogInCode", { phone });

      const { code, message } = await world.send(action);
      assert.equal(code, "under_18");
      assert.match(message ?? "", /18 and older/);

      const { db, patId } = world;
      assert.equal(await db.profile.count({ where: { accountId: patId } }), 0);
      assert.equal(await db.session.count({ where: { accountId: patId } }), 0);
      assert.equal(await db.loginCode.count({ where: { phone } }), 0);
      assert.equal(await db.waitlistEntry.count({ where: { phone } }), 0);
      assert.equal(await db.actionRequest.count({ where: { accountId: patId } }), 0);
      const account = await db.account.findUniqueOrThrow({ where: { id: patId } });
      assert.deepEqual(account.deletedAt, start);
      assert.equal(world.idChecks.size, 0);
      for (const token of [undefined, otherPhone]) {
        assert.equal((await world.send("startIdCheck", {}, token)).code, "not_signed_in");
      }
      assert.equal((await world.send("startIdCheck", {}, sam)).ok, true);
    },
  );
}

await idTest(
  "under 18 closes the account even if the provider can't delete the check",
  async (world, t) => {
    const log = t.mock.method(console, "error", () => undefined);
    t.mock.method(world.identity, "forget", () => Promise.reject(new Error("service offline")));
    await world.usePage("under_18");
    assert.equal((await world.send("finishIdCheck")).code, "under_18");
    assert.equal(await world.db.profile.count({ where: { accountId: world.patId } }), 0);
    assert.deepEqual(log.mock.calls[0]?.arguments.slice(1), [world.patId]);
  },
);

await idTest(
  "someone whose account was closed can sign up again with the number",
  async (world) => {
    await world.usePage("under_18");
    await world.send("finishIdCheck");
    const person = { firstName: "Pat", lastName: "Test", phone };
    assert.equal((await world.send("requestLogInCode", { phone })).code, "unknown_number");
    assert.equal((await world.send("requestSignUpCode", person)).ok, true);
    const text = world.texts.at(-1);
    const code = text && "code" in text ? text.code : assert.fail("No code was texted");
    const { ok, data } = await world.send("signUp", { ...person, code });
    assert.equal(ok, true);
    assert.notEqual(data?.accountId, world.patId);
  },
);

await idTest("a name an admin has to settle holds the ID check until then", async (world) => {
  const { db, send, patId, idChecks } = world;
  const { firstName, lastName } = await world.profile();
  const look = await db.contentCheck.create({
    data: {
      accountId: patId,
      place: "name",
      words: [
        { field: "firstName", text: firstName },
        { field: "lastName", text: lastName },
      ],
      answer: "no",
      reason: "harassing_or_hateful",
      rulesVersion: 1,
      answeredAt: start,
    },
  });
  const settle = (letUp: boolean) =>
    db.contentCheck.update({
      where: { id: look.id },
      data: { letUp, lookedAt: start, lookedById: world.samId },
    });

  assert.equal((await send("startIdCheck")).code, "name_being_checked");
  await settle(false);
  assert.equal((await send("startIdCheck")).code, "name_not_allowed");
  assert.equal(idChecks.size, 0);

  // Another name isn't held by the old one.
  await db.profile.update({ where: { accountId: patId }, data: { lastName: "Hale" } });
  assert.equal((await send("startIdCheck")).ok, true);
  await db.profile.update({ where: { accountId: patId }, data: { lastName } });
  assert.equal((await send("startIdCheck")).code, "name_not_allowed");
  await settle(true);
  assert.equal((await send("startIdCheck")).ok, true);
});
