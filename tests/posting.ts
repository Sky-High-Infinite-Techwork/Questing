// What the posting tests share: people on a real database, sending actions through the one entry point.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import { actionHeaders, type ActionInput, type ActionResult } from "@questing/shared/action";
import type * as contracts from "@questing/shared/actions/posting";
import { jobTypes } from "@questing/shared/job-types";

import { withTestDatabase } from "./database.ts";
import { withRaceDatabase } from "./race-database.ts";
import {
  createStandingChanges,
  type EndOpenPosts,
} from "../server/src/accounts/standing/change-standing.ts";
import { refuseWhenPaused } from "../server/src/accounts/standing/refuse-when-paused.ts";
import { answerAction } from "../server/src/actions/answer.ts";
import { createPostingActions } from "../server/src/posting/actions.ts";
import type { Flags } from "../server/src/posting/checks.ts";

export const minute = 60_000;
export const hour = 60 * minute;

export type SentQuest = ActionInput<typeof contracts.postQuest>["quest"];

const common = {
  title: "Rake the front yard",
  description: "Bag the leaves too.",
  // Any kind on the list, so changing the list breaks no test.
  jobType: jobTypes[0],
  startsAt: "2027-01-05T16:00:00.000Z",
  endsAt: "2027-01-05T19:00:00.000Z",
  place: {
    address: "1 Test Street",
    town: "Afton",
    state: "WY",
    latitude: 42.7251,
    longitude: -110.9327,
  },
  hiring: { mode: "apply", counterOffersAllowed: false },
  audience: { kind: "everyone" },
  repeats: null,
  proof: { photos: true, video: false, note: true },
  needsCheck: false,
  materials: "none",
  workerMaterialsAllowed: false,
  tools: [
    { name: "Leaf bags", source: "poster_has" },
    { name: "Rake", source: "worker_brings" },
  ],
  dontShowcase: false,
} satisfies Omit<SentQuest, "kind" | "payCents" | "payUnit">;

export const paidJob = {
  ...common,
  kind: "paid",
  payCents: 6000,
  payUnit: "job",
} satisfies SentQuest;
export const helpRequest = { ...common, kind: "help" } satisfies SentQuest;

interface Answer {
  readonly ok: boolean;
  readonly code?: string;
  readonly message?: string;
  readonly data?: unknown;
}

type Fixture = Pick<
  Parameters<Parameters<typeof withTestDatabase>[0]>[0],
  "db" | "poster" | "worker"
>;
export type World = Awaited<ReturnType<typeof makeWorld>>;

/** Pat posts and has a checked ID. Sam works. Neither knows the other yet. */
async function makeWorld({ db, poster, worker }: Fixture, flags: Flags = { video: false }) {
  let now = new Date("2027-01-04T19:00:00.000Z").getTime();
  const pat = poster.id;
  const sam = worker.id;
  const verify = (accountId: string) =>
    db.profile.update({ where: { accountId }, data: { idVerifiedAt: new Date(now) } });
  await verify(pat);
  const clock = () => new Date(now);
  const actions = createPostingActions({ db, clock, flags, refuseWhenPaused });
  const newRequest = () => ({
    [actionHeaders.requestId]: randomUUID(),
    [actionHeaders.happenedAt]: clock().toISOString(),
  });

  async function send(
    name: string,
    input: object,
    as = pat,
    headers = newRequest(),
  ): Promise<Answer> {
    const request = new Request(`https://questing.test/actions/${name}`, {
      method: "POST",
      body: JSON.stringify(input),
      headers: { ...headers, "content-type": "application/json", authorization: `Bearer ${as}` },
    });
    const findPerson = (accountId: string) => Promise.resolve({ accountId, sessionId: "unused" });
    return (await (
      await answerAction(request, name, { actions, findPerson, db, clock })
    ).json()) as Answer;
  }

  return {
    db,
    pat,
    sam,
    send,
    newRequest,
    clock,
    verify,
    pass: (time: number) => {
      now += time;
    },
    /** The code it was refused with, or "ok". */
    outcome: async (name: string, input: object, as = pat) => {
      const { ok, code } = await send(name, input, as);
      return ok ? "ok" : code;
    },
    post: async (quest: SentQuest, as = pat): Promise<string> => {
      const { data } = await send("postQuest", { postKey: randomUUID(), quest }, as);
      return (data as { questId?: string } | undefined)?.questId ?? assert.fail("Not posted");
    },
    addPerson: async (firstName: string): Promise<string> => {
      const profile = { firstName, lastName: "Test", phone: randomUUID() };
      return (await db.account.create({ data: { profile: { create: profile } } })).id;
    },
    favor: (accountId: string, personId: string) =>
      db.favorite.create({ data: { accountId, personId } }),
    block: (blockerId: string, blockedId: string) =>
      db.blockedPerson.create({ data: { blockerId, blockedId } }),
    deleteAccount: async (id: string) => {
      await db.profile.delete({ where: { accountId: id } });
      await db.account.update({ where: { id }, data: { deletedAt: new Date(now) } });
    },
  };
}

/** For posts that repeat or go to picked people. Both switches are off for everyone today. */
export const picksPeople: Flags = { video: false, favorites: true, regulars: true };

/** Every switch is off unless the test passes its own. */
export function postingTest(name: string, run: (world: World) => Promise<void>, flags?: Flags) {
  return test(name, () =>
    withTestDatabase(async (fixture) => run(await makeWorld(fixture, flags))),
  );
}

/** For two things at the same moment. */
export function raceTest(name: string, run: (world: World) => Promise<void>) {
  return test(name, () => withRaceDatabase(async (fixture) => run(await makeWorld(fixture))));
}

export type Data<Name extends "listMyPosts" | "loadMyPost" | "loadQuest"> = Extract<
  ActionResult<(typeof contracts)[Name]>,
  { ok: true }
>["data"];

export async function load<Name extends "listMyPosts" | "loadMyPost" | "loadQuest">(
  world: World,
  name: Name,
  input: object,
  as = world.pat,
): Promise<Data<Name>> {
  const { ok, data, code } = await world.send(name, input, as);
  assert.ok(ok, code);
  return data as Data<Name>;
}

export const favoritesFirst = (workerId: string | null) =>
  ({
    ...paidJob,
    audience: { kind: "favorites_first", headStartHours: 3, workerId },
  }) satisfies SentQuest;
export const regularsOf = (...workerIds: string[]) =>
  ({
    ...paidJob,
    repeats: "every_two_weeks",
    audience: { kind: "regulars", workerIds, responseHours: 24 },
  }) satisfies SentQuest;

export const offer = ({ db, sam }: World, questId: string, amountCents: number | null = null) =>
  db.offer.create({ data: { questId, workerId: sam, amountCents } });

/** What each person was told, oldest first. */
export async function told({ db }: World, accountId: string) {
  const saved = await db.notification.findMany({
    where: { accountId },
    orderBy: { createdAt: "asc" },
  });
  return saved.map(({ kind, questId, newestLine }) => ({ kind, questId, line: newestLine }));
}

export async function hire(world: World, questId: string, status: "booked" | "done" | "canceled") {
  await world.db.quest.update({
    where: { id: questId },
    data: { status, hiredWorkerId: world.sam },
  });
}

const reasons = { reason: "scamming", why: "Two people told us the same thing." } as const;

/** Pauses, closes and opens Pat's account, as an admin does. */
export async function makeAdmin(
  { db, pat }: World,
  endOpenPosts: EndOpenPosts = () => Promise.resolve(),
) {
  const { id: adminId } = await db.account.create({ data: { isAdmin: true } });
  const who = { accountId: pat, adminId };
  const clock = () => new Date("2027-01-04T19:00:00.000Z");
  const changes = createStandingChanges({ db, clock, numberKey: "a made-up key", endOpenPosts });
  return {
    pause: async () => {
      assert.equal(await changes.pause({ ...who, ...reasons }), "done");
    },
    close: async () => {
      assert.equal(await changes.close({ ...who, ...reasons }), "done");
    },
    open: async () => {
      assert.equal(await changes.open(who), "done");
    },
  };
}
