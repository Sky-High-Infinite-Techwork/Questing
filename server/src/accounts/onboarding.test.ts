// Runs the steps after signing in through the real entry point, on a real database.
import assert from "node:assert/strict";
import { test } from "node:test";

import { withTestDatabase } from "../../../tests/database.ts";
import { answerAction } from "../actions/answer.ts";
import { createOnboardingActions } from "./onboarding.ts";

const answers = {
  town: "Afton",
  travelRadiusMiles: 25,
  findsWork: true,
  postsQuests: false,
  jobTypes: ["Yard cleanup"],
  emergencyContact: { name: "Sam Lee", phone: "307-555-0177", relationship: "Friend" },
  promiseAccepted: true,
};
const phone = "+13075550101";
const elsewhere = "somewhere else";

type Fixture = Parameters<Parameters<typeof withTestDatabase>[0]>[0];

/** The poster from the fixture has signed up, and has no town yet. */
function onboardingTest(name: string, run: (world: ReturnType<typeof makeWorld>) => Promise<void>) {
  return test(name, () => withTestDatabase((fixture) => run(makeWorld(fixture))));
}

function makeWorld({ db, poster, worker }: Fixture) {
  const setup = {
    actions: createOnboardingActions(db),
    findPerson: (token: string) => {
      const accountId = { pat: poster.id, sam: worker.id }[token];
      return Promise.resolve(accountId ? { accountId, sessionId: "unused" } : null);
    },
    db,
    clock: () => new Date("2027-01-04T19:00:00Z"),
  };
  async function send(name: string, input: object, token = "pat"): Promise<unknown> {
    const request = new Request(`https://questing.test/actions/${name}`, {
      method: "POST",
      body: JSON.stringify(input),
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    });
    return (await answerAction(request, name, setup)).json();
  }
  const profile = () => db.profile.findUniqueOrThrow({ where: { accountId: poster.id } });
  return { db, send, profile, accountId: poster.id, otherId: worker.id };
}

await onboardingTest("the answers are saved to the person who sent them", async (world) => {
  const answer = await world.send("finishOnboarding", answers);
  assert.deepEqual(answer, { ok: true, data: { accountId: world.accountId } });
  const saved = await world.profile();
  assert.deepEqual(
    [saved.town, saved.travelRadiusMiles, saved.findsWork, saved.postsQuests, saved.jobTypes],
    ["Afton", 25, true, false, ["Yard cleanup"]],
  );
  assert.deepEqual(
    [saved.emergencyName, saved.emergencyPhone, saved.emergencyRelationship],
    ["Sam Lee", "+13075550177", "Friend"],
  );
  const other = await world.db.profile.findUniqueOrThrow({ where: { accountId: world.otherId } });
  assert.equal(other.town, null);
});

await onboardingTest("one unknown kind of work rejects the whole submission", async (world) => {
  await world.send("joinWaitlist", { town: elsewhere });
  const before = await world.profile();
  const answer = await world.send("finishOnboarding", {
    ...answers,
    jobTypes: ["Moving", "Yard work"],
  });
  assert.partialDeepStrictEqual(answer, { ok: false, code: "bad_input" });
  assert.deepEqual(await world.profile(), before);
  assert.equal(await world.db.waitlistEntry.count(), 1);
});

await onboardingTest("someone who only posts can choose no kinds of work", async (world) => {
  const answer = await world.send("finishOnboarding", {
    ...answers,
    findsWork: false,
    postsQuests: true,
    jobTypes: [],
  });
  assert.deepEqual(answer, { ok: true, data: { accountId: world.accountId } });
  assert.deepEqual((await world.profile()).jobTypes, []);
});

await onboardingTest("sending the answers again replaces them", async (world) => {
  await world.send("finishOnboarding", answers);
  await world.send("finishOnboarding", { ...answers, town: "Thayne", emergencyContact: null });
  const saved = await world.profile();
  assert.deepEqual([saved.town, saved.emergencyName, saved.emergencyPhone], ["Thayne", null, null]);
});

await onboardingTest("a town outside the area is refused and nothing is saved", async (world) => {
  const answer = await world.send("finishOnboarding", { ...answers, town: "Jackson" });
  assert.equal((answer as { code: string }).code, "outside_area");
  assert.equal((await world.profile()).town, null);
  assert.equal((await world.profile()).findsWork, false);
});

await onboardingTest(
  "joining the waitlist twice keeps one entry, on their number",
  async (world) => {
    assert.deepEqual(await world.send("joinWaitlist", { town: elsewhere }), { ok: true, data: {} });
    await world.send("joinWaitlist", { town: "Jackson" });
    const entries = await world.db.waitlistEntry.findMany();
    assert.deepEqual(
      entries.map((entry) => [entry.phone, entry.town]),
      [[phone, "Jackson"]],
    );
  },
);

await onboardingTest("finishing takes only that person off the waitlist", async (world) => {
  await world.send("joinWaitlist", { town: elsewhere });
  await world.db.waitlistEntry.create({ data: { phone: "+13075550188", town: elsewhere } });
  await world.send("finishOnboarding", answers);
  const left = await world.db.waitlistEntry.findMany();
  assert.deepEqual(
    left.map((entry) => entry.phone),
    ["+13075550188"],
  );
});

await onboardingTest("loading the account shows how far they have come", async (world) => {
  const start = {
    accountId: world.accountId,
    firstName: "Pat",
    town: null,
    findsWork: false,
    postsQuests: false,
    isIdVerified: false,
    standing: "fine",
  };
  assert.deepEqual(await world.send("loadMyAccount", {}), { ok: true, data: start });
  await world.send("finishOnboarding", answers);
  await world.db.profile.update({ where: { phone }, data: { idVerifiedAt: new Date() } });
  assert.deepEqual(await world.send("loadMyAccount", {}), {
    ok: true,
    data: { ...start, town: "Afton", findsWork: true, isIdVerified: true },
  });
});

await onboardingTest("no one can load or change another person's account", async (world) => {
  const asked = { accountId: world.accountId };
  const loaded = await world.send("loadMyAccount", asked, "sam");
  assert.equal((loaded as { data: { accountId: string } }).data.accountId, world.otherId);
  await world.send("finishOnboarding", { ...answers, ...asked }, "sam");
  assert.equal((await world.profile()).town, null);
});

const inputs = {
  finishOnboarding: answers,
  joinWaitlist: { town: "Jackson" },
  loadMyAccount: {},
};

await onboardingTest("a signed-out phone can do none of it", async (world) => {
  for (const [name, input] of Object.entries(inputs)) {
    const answer = (await world.send(name, input, "stranger")) as { code: string };
    assert.equal(answer.code, "not_signed_in", name);
  }
  assert.equal(await world.db.waitlistEntry.count(), 0);
});

for (const [name, input] of Object.entries(inputs)) {
  await onboardingTest(`${name} asks for a sign-in when the account just closed`, async (world) => {
    await world.db.profile.delete({ where: { accountId: world.accountId } });
    const answer = (await world.send(name, input)) as { code: string };
    assert.equal(answer.code, "not_signed_in");
    assert.equal(await world.db.waitlistEntry.count(), 0);
  });
}
