// Lists and signs out phones through the real entry point, on a real database.
import assert from "node:assert/strict";
import { test } from "node:test";

import { loadMyPhones } from "@questing/shared/actions/contact";

import { withTestDatabase } from "../../../../tests/database.ts";
import { answerAction } from "../../actions/answer.ts";
import { createSignOutActions } from "../end-key/sign-out.ts";
import { createFindPerson, startSession } from "../sessions.ts";
import { createPhoneActions } from "./signed-in-phones.ts";

type Fixture = Parameters<Parameters<typeof withTestDatabase>[0]>[0];
type World = ReturnType<typeof makeWorld>;

function phonesTest(name: string, run: (world: World) => Promise<void>) {
  return test(name, () => withTestDatabase((fixture) => run(makeWorld(fixture))));
}

const day = 24 * 60 * 60_000;
const start = new Date("2027-01-04T19:00:00Z").getTime();

function makeWorld({ db, poster, worker }: Fixture) {
  let now = start;
  const clock = () => new Date(now);
  const setup = {
    actions: { ...createPhoneActions({ db, clock }), ...createSignOutActions(db) },
    findPerson: createFindPerson(db, clock),
    db,
    clock,
  };

  async function send(name: string, input: object, token?: string): Promise<unknown> {
    const request = new Request(`https://questing.test/actions/${name}`, {
      method: "POST",
      body: JSON.stringify(input),
      headers: {
        "content-type": "application/json",
        ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
      },
    });
    return (await answerAction(request, name, setup)).json();
  }

  const signIn = (accountId: string, model?: string) =>
    db.$transaction(async (tx) => (await startSession(tx, accountId, clock(), model)).sessionToken);
  return {
    db,
    pat: poster.id,
    sam: worker.id,
    pass: (days: number) => {
      now += days * day;
    },
    signInPat: (model?: string) => signIn(poster.id, model),
    signInSam: (model?: string) => signIn(worker.id, model),
    send,
    phones: async (token: string) => {
      const answer = (await send("loadMyPhones", {}, token)) as { ok: boolean; data: unknown };
      assert.equal(answer.ok, true, JSON.stringify(answer));
      return loadMyPhones.output.parse(answer.data).phones;
    },
    signOutPhone: (phoneId: string, token?: string) => send("signOutPhone", { phoneId }, token),
  };
}

const done = { ok: true, data: {} };
const codeOf = (answer: unknown) => (answer as { code?: string }).code;

await phonesTest("this phone comes first, then the one used last", async (world) => {
  const oldest = await world.signInPat("iPhone 12");
  world.pass(1);
  await world.signInPat("Pixel 8");
  world.pass(1);
  await world.signInPat();
  await world.signInSam("Galaxy S24");

  const phones = await world.phones(oldest);
  assert.deepEqual(
    phones.map(({ model, isThisPhone, town }) => ({ model, isThisPhone, town })),
    [
      { model: "iPhone 12", isThisPhone: true, town: null },
      { model: null, isThisPhone: false, town: null },
      { model: "Pixel 8", isThisPhone: false, town: null },
    ],
  );
  assert.equal(phones[2]?.lastUsedAt, new Date(start + day).toISOString());
});

await phonesTest(
  "hidden characters in a model never stop a sign-in, and are not kept",
  async (world) => {
    const token = await world.signInPat("\u202ePixel\u0000 8\n\ud800");
    assert.equal((await world.phones(token))[0]?.model, "Pixel 8");
    const hiddenOnly = await world.signInSam("\u0000 \u200b");
    assert.equal((await world.phones(hiddenOnly))[0]?.model, null);
  },
);

await phonesTest("the list says nothing that could sign someone in or out", async (world) => {
  const token = await world.signInPat("iPhone 12");
  const answer = JSON.stringify(await world.send("loadMyPhones", {}, token));
  const [saved] = await world.db.session.findMany();
  assert.ok(saved?.endKeyHash);
  for (const secret of [token, saved.tokenHash, saved.endKeyHash]) {
    assert.ok(!answer.includes(secret));
  }
});

await phonesTest("a phone unused for 90 days is signed out, so it isn't listed", async (world) => {
  await world.signInPat("Pixel 8");
  world.pass(89);
  const token = await world.signInPat("iPhone 12");
  assert.equal((await world.phones(token)).length, 2);
  world.pass(1);
  assert.deepEqual(
    (await world.phones(token)).map(({ model }) => model),
    ["iPhone 12"],
  );
});

await phonesTest("signing out another phone ends it, and only it", async (world) => {
  const mine = await world.signInPat("iPhone 12");
  const lost = await world.signInPat("Pixel 8");
  const tablet = await world.signInPat("Galaxy Tab");
  const lostId = (await world.phones(lost))[0]?.id ?? "";

  assert.deepEqual(await world.signOutPhone(lostId, mine), done);
  assert.equal(codeOf(await world.send("loadMyPhones", {}, lost)), "not_signed_in");
  assert.equal((await world.phones(mine)).length, 2);
  assert.equal((await world.phones(tablet)).length, 2);
  // The answer can get lost, so the same tap again is fine.
  assert.deepEqual(await world.signOutPhone(lostId, mine), done);
});

await phonesTest("this phone isn't signed out this way", async (world) => {
  const mine = await world.signInPat();
  const id = (await world.phones(mine))[0]?.id ?? "";
  assert.equal(codeOf(await world.signOutPhone(id, mine)), "is_this_phone");
  assert.equal((await world.phones(mine)).length, 1);
});

await phonesTest("someone else's phone stays signed in, and the answer hides it", async (world) => {
  const mine = await world.signInPat();
  const sams = await world.signInSam();
  const samsId = (await world.phones(sams))[0]?.id ?? "";
  assert.deepEqual(await world.signOutPhone(samsId, mine), done);
  assert.equal((await world.phones(sams)).length, 1);
});

await phonesTest("both need a sign-in, and work on a closed account", async (world) => {
  const mine = await world.signInPat();
  const lost = await world.signInPat();
  const lostId = (await world.phones(lost))[0]?.id ?? "";
  assert.equal(codeOf(await world.send("loadMyPhones", {})), "not_signed_in");
  assert.equal(codeOf(await world.signOutPhone(lostId)), "not_signed_in");

  await world.db.standing.create({
    data: {
      accountId: world.pat,
      closedAt: new Date(start),
      closedById: world.sam,
      closeReason: "scamming",
      closeWhy: "A test",
    },
  });
  assert.equal((await world.phones(mine)).length, 2);
  assert.deepEqual(await world.signOutPhone(lostId, mine), done);
  assert.equal((await world.phones(mine)).length, 1);
});
