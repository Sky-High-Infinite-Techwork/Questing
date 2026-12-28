// Signs people out through the real entry point, on a real database, with and without a signal.
import assert from "node:assert/strict";
import { test } from "node:test";

import * as settings from "@questing/shared/actions/settings";

import { withTestDatabase } from "../../../../tests/database.ts";
import { answerAction } from "../../actions/answer.ts";
import { registerActions } from "../../actions/handlers.ts";
import { createFindPerson, startSession } from "../sessions.ts";
import { createSignOutActions } from "./sign-out.ts";

type Fixture = Parameters<Parameters<typeof withTestDatabase>[0]>[0];
type World = ReturnType<typeof makeWorld>;

function signOutTest(name: string, run: (world: World) => Promise<void>) {
  return test(name, () => withTestDatabase((fixture) => run(makeWorld(fixture))));
}

function makeWorld({ db, poster, worker }: Fixture) {
  const clock = () => new Date("2027-01-04T19:00:00Z");
  const setup = {
    actions: {
      ...createSignOutActions(db),
      // Any other action, to see who is signed in.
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

  const signIn = (accountId: string) =>
    db.$transaction((tx) => startSession(tx, accountId, clock()));
  return {
    signInPat: () => signIn(poster.id),
    signInSam: () => signIn(worker.id),
    signOut: (input: { endKey?: string }, token?: string) => send("signOut", input, token),
    isSignedIn: async (token: string) => {
      const answer = (await send("updateProfile", {}, token)) as { ok: boolean; code?: string };
      if (!answer.ok) assert.equal(answer.code, "not_signed_in");
      return answer.ok;
    },
    deleteAccount: (id: string) =>
      db.account.update({ where: { id }, data: { deletedAt: clock() } }),
    sessionsLeft: () => db.session.count(),
  };
}

const done = { ok: true, data: {} };

await signOutTest("signing out ends this device's session and no other", async (world) => {
  const phone = await world.signInPat();
  const tablet = await world.signInPat();
  const sam = await world.signInSam();
  assert.deepEqual(await world.signOut({}, phone.sessionToken), done);
  assert.equal(await world.isSignedIn(phone.sessionToken), false);
  assert.equal(await world.isSignedIn(tablet.sessionToken), true);
  assert.equal(await world.isSignedIn(sam.sessionToken), true);
  assert.equal(await world.sessionsLeft(), 2);
});

await signOutTest(
  "an end key ends its own session with no sign-in on the request",
  async (world) => {
    const phone = await world.signInPat();
    const tablet = await world.signInPat();
    assert.deepEqual(await world.signOut({ endKey: phone.endKey }), done);
    assert.equal(await world.isSignedIn(phone.sessionToken), false);
    assert.equal(await world.isSignedIn(tablet.sessionToken), true);
  },
);

await signOutTest(
  "an end key never ends the session of whoever is signed in now",
  async (world) => {
    const pat = await world.signInPat();
    const sam = await world.signInSam();
    assert.deepEqual(await world.signOut({ endKey: pat.endKey }, sam.sessionToken), done);
    assert.equal(await world.isSignedIn(pat.sessionToken), false);
    assert.equal(await world.isSignedIn(sam.sessionToken), true);
  },
);

await signOutTest("two sign-outs with no signal both end, sent together or not", async (world) => {
  const first = await world.signInPat();
  const second = await world.signInSam();
  const answers = await Promise.all([
    world.signOut({ endKey: first.endKey }),
    world.signOut({ endKey: second.endKey }),
  ]);
  assert.deepEqual(answers, [done, done]);
  assert.equal(await world.sessionsLeft(), 0);
});

await signOutTest("a used or made-up key gets the same answer and ends nothing", async (world) => {
  const old = await world.signInPat();
  await world.signOut({ endKey: old.endKey });
  const pat = await world.signInPat();
  // A sign-in token sent as a key is no different.
  for (const endKey of [old.endKey, "made-up", old.sessionToken, pat.sessionToken]) {
    assert.deepEqual(await world.signOut({ endKey }), done);
    assert.deepEqual(await world.signOut({ endKey }, pat.sessionToken), done);
  }
  assert.equal(await world.isSignedIn(pat.sessionToken), true);
});

await signOutTest("an end key signs no one in, and cannot sign out as a sign-in", async (world) => {
  const pat = await world.signInPat();
  assert.equal(await world.isSignedIn(pat.endKey), false);
  assert.partialDeepStrictEqual(await world.signOut({}, pat.endKey), { code: "not_signed_in" });
  assert.equal(await world.isSignedIn(pat.sessionToken), true);
});

await signOutTest("with no sign-in and no key, or a bad key, nothing ends", async (world) => {
  const pat = await world.signInPat();
  assert.partialDeepStrictEqual(await world.signOut({}), { code: "not_signed_in" });
  const empty = await world.signOut({ endKey: "" }, pat.sessionToken);
  assert.partialDeepStrictEqual(empty, { code: "bad_input" });
  assert.equal(await world.isSignedIn(pat.sessionToken), true);
});

await signOutTest(
  "signing out again after a lost answer says no one is signed in",
  async (world) => {
    const pat = await world.signInPat();
    await world.signOut({}, pat.sessionToken);
    const again = await world.signOut({}, pat.sessionToken);
    assert.partialDeepStrictEqual(again, { code: "not_signed_in" });
  },
);

await signOutTest("an end key still ends the session of a deleted account", async (world) => {
  const pat = await world.signInPat();
  await world.deleteAccount(pat.accountId);
  assert.deepEqual(await world.signOut({ endKey: pat.endKey }), done);
  assert.equal(await world.sessionsLeft(), 0);
});
