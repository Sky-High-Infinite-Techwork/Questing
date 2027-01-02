// Posts quests through the real entry point, on a real database.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { alwaysNeedsBackgroundCheck, jobTypes } from "@questing/shared/job-types";

import {
  favoritesFirst,
  helpRequest,
  hour,
  minute,
  paidJob,
  picksPeople,
  postingTest,
  raceTest,
  regularsOf,
  type SentQuest,
  type World,
} from "../../../tests/posting.ts";

const paid = paidJob;
const postOf = (quest: SentQuest) => ({ postKey: randomUUID(), quest });
/** The fixture already gives Pat two quests. */
const countNew = async ({ db }: World) => (await db.quest.count()) - 2;

/** The post is refused and saves nothing. The same key then works once the quest is fixed. */
async function refuses(world: World, bad: SentQuest, code: string) {
  const { postKey } = postOf(bad);
  const before = await countNew(world);
  assert.equal(await world.outcome("postQuest", { postKey, quest: bad }), code);
  assert.equal(await countNew(world), before);
  assert.equal(await world.db.questRepeat.count(), 0);
  assert.equal(await world.outcome("postQuest", { postKey, quest: paid }), "ok");
}

await postingTest("a paid job is saved open, with everything the poster decided", async (world) => {
  const { data } = await world.send("postQuest", postOf(paid));
  const { questId, status } = data as { questId: string; status: string };
  assert.equal(status, "open");
  const saved = await world.db.quest.findUniqueOrThrow({
    where: { id: questId },
    include: { tools: { orderBy: { name: "asc" }, select: { name: true, source: true } } },
  });
  const { id, postKey, createdAt, headStartFrom, expiresAt, tools, ...columns } = saved;
  assert.ok(id && postKey);
  assert.deepEqual(createdAt, new Date("2027-01-04T19:00:00Z"));
  assert.deepEqual(headStartFrom, createdAt);
  // The database's own clock fills this in until issue 477 sets it from the server's.
  assert.ok(expiresAt > new Date());
  assert.deepEqual(tools, paid.tools);
  assert.deepEqual(columns, {
    posterId: world.pat,
    kind: "paid",
    status: "open",
    title: paid.title,
    description: paid.description,
    jobType: paid.jobType,
    payCents: 6000,
    payUnit: "job",
    startsAt: new Date(paid.startsAt),
    endsAt: new Date(paid.endsAt),
    place: paid.place.address,
    town: "Afton",
    state: "WY",
    latitude: 42.7251,
    longitude: -110.9327,
    hiringMode: "apply",
    claimingAllowed: false,
    claimRangeMinutes: null,
    audience: "everyone",
    favoritesHeadStartHours: null,
    regularResponseHours: null,
    directedToId: null,
    repeatId: null,
    asksPhotos: true,
    asksVideo: false,
    asksNote: true,
    counterOffersAllowed: false,
    backgroundCheckRequired: false,
    materials: "none",
    workerMaterialsAllowed: false,
    dontShowcase: false,
    hiredWorkerId: null,
    finishedAt: null,
    canceledAt: null,
    canceledById: null,
    endedBecause: null,
  });
});

await postingTest("a help request has no pay, and first come keeps its range", async (world) => {
  const read = async (quest: SentQuest) =>
    world.db.quest.findUniqueOrThrow({ where: { id: await world.post(quest) } });
  const help = await read({
    ...helpRequest,
    hiring: { mode: "first_come", claimRangeMinutes: 10 },
  });
  assert.deepEqual([help.kind, help.payCents, help.payUnit], ["help", null, null]);
  assert.deepEqual(
    [help.hiringMode, help.claimingAllowed, help.claimRangeMinutes],
    ["first_come", true, 10],
  );
  const watched = await read({ ...paid, hiring: { mode: "first_come", claimRangeMinutes: null } });
  assert.deepEqual([watched.claimingAllowed, watched.claimRangeMinutes], [false, null]);
});

await postingTest("the same post sent again answers with the first quest", async (world) => {
  const post = postOf(paid);
  const first = await world.send("postQuest", post);
  const { questId } = first.data as { questId: string };
  await world.db.quest.update({ where: { id: questId }, data: { status: "canceled" } });
  await world.db.profile.update({ where: { accountId: world.pat }, data: { idVerifiedAt: null } });
  world.pass(48 * hour);
  const again = await world.send("postQuest", post);
  assert.deepEqual(again, { ok: true, data: { questId, status: "canceled" } });
  assert.equal(await countNew(world), 1);
});

await postingTest("another person using the same key makes their own quest", async (world) => {
  const post = postOf(paid);
  await world.verify(world.sam);
  const [pats, sams] = [
    await world.send("postQuest", post),
    await world.send("postQuest", post, world.sam),
  ];
  assert.equal(pats.ok && sams.ok, true);
  assert.notDeepEqual(pats.data, sams.data);
});

await raceTest("the same post sent many times at once makes one quest", async (world) => {
  const post = postOf(paid);
  const answers = await Promise.all(Array.from({ length: 6 }, () => world.send("postQuest", post)));
  assert.equal(answers[0]?.ok, true);
  for (const answer of answers) assert.deepEqual(answer, answers[0]);
  assert.equal(await countNew(world), 1);
});

await postingTest("someone without a checked ID can't post", async (world) => {
  const post = postOf(paid);
  assert.equal(await world.outcome("postQuest", post, world.sam), "id_not_verified");
  assert.equal(await countNew(world), 0);
  await world.verify(world.sam);
  assert.equal(await world.outcome("postQuest", post, world.sam), "ok");
});

await postingTest("a place outside the area is refused", async (world) => {
  const { place } = paid;
  await refuses(world, { ...paid, place: { ...place, town: "Jackson" } }, "outside_area");
  await refuses(world, { ...paid, place: { ...place, state: "ID" } }, "outside_area");
  await refuses(world, { ...paid, place: { ...place, latitude: 40.7 } }, "outside_area");
});

await postingTest("a start may be up to 10 minutes ago, and no more", async (world) => {
  world.pass(21 * hour + 10 * minute);
  assert.equal(await world.outcome("postQuest", postOf(paid)), "ok");
  world.pass(1);
  assert.equal(await world.outcome("postQuest", postOf(paid)), "starts_in_past");
});

await postingTest(
  "a job type or head start that isn't on offer is refused",
  async (world) => {
    const unknown = await world.send("postQuest", postOf({ ...paid, jobType: "Juggling" }));
    assert.equal(unknown.message, "Pick a job type from the list.");
    await refuses(world, { ...paid, jobType: "Juggling" }, "bad_input");
    await world.favor(world.pat, world.sam);
    const headStart = (headStartHours: number) =>
      postOf({ ...paid, audience: { kind: "favorites_first", headStartHours, workerId: null } });
    assert.equal(await world.outcome("postQuest", headStart(168)), "ok");
    assert.equal(await world.outcome("postQuest", headStart(169)), "bad_input");
  },
  picksPeople,
);

await postingTest("a job that asks for a video is refused while video is off", async (world) => {
  for (const quest of [paid, helpRequest]) {
    for (const photos of [true, false]) {
      await refuses(world, { ...quest, proof: { photos, video: true, note: true } }, "bad_input");
    }
  }
  const asksVideo = postOf({ ...paid, proof: { ...paid.proof, video: true } });
  const { message } = await world.send("postQuest", asksVideo);
  assert.equal(message, "Videos aren’t ready yet. Ask for photos or a written note instead.");
});

await postingTest("childcare always needs a background check, whatever was sent", async (world) => {
  const needsIt = async (quest: SentQuest) => {
    const id = await world.post(quest);
    return (await world.db.quest.findUniqueOrThrow({ where: { id } })).backgroundCheckRequired;
  };
  const care = jobTypes.filter(alwaysNeedsBackgroundCheck);
  assert.ok(care.length > 0);
  for (const jobType of care) assert.equal(await needsIt({ ...paid, jobType }), true);
  assert.equal(await needsIt({ ...paid, needsCheck: true }), true);
  assert.equal(await needsIt(paid), false);
});

await postingTest(
  "favorites first needs a favorite who can still be asked",
  async (world) => {
    const quest = favoritesFirst(null);
    await refuses(world, quest, "worker_unavailable");
    await world.favor(world.sam, world.pat);
    assert.equal(await world.outcome("postQuest", postOf(quest)), "worker_unavailable");
    await world.favor(world.pat, world.sam);
    assert.equal(await world.outcome("postQuest", postOf(quest)), "ok");
    await world.deleteAccount(world.sam);
    assert.equal(await world.outcome("postQuest", postOf(quest)), "worker_unavailable");
  },
  picksPeople,
);

await postingTest(
  "a picked worker must be a favorite or have finished a job",
  async (world) => {
    const { db, pat, sam } = world;
    const [lee, max] = [await world.addPerson("Lee"), await world.addPerson("Max")];
    const pick = (id: string) => world.outcome("postQuest", postOf(favoritesFirst(id)));
    assert.equal(await pick(sam), "worker_unavailable");
    assert.equal(await pick(randomUUID()), "worker_unavailable");
    assert.equal(await pick(pat), "worker_unavailable");
    await world.favor(pat, sam);
    assert.equal(await pick(sam.toUpperCase()), "ok");
    const jobs = async (other: string, jobsDone: number) => {
      const [firstId = "", secondId = ""] = [pat, other].sort();
      await db.sharedHistory.create({
        data: { firstId, secondId, jobsDone, lastJobAt: new Date("2026-12-01T19:00:00Z") },
      });
    };
    await jobs(lee, 1);
    await jobs(max, 0);
    assert.equal(await pick(lee), "ok");
    assert.equal(await pick(max), "worker_unavailable");
  },
  picksPeople,
);

await postingTest(
  "a block either way, or a deleted account, can't be picked",
  async (world) => {
    const { pat } = world;
    for (const spoil of [
      (id: string) => world.block(pat, id),
      (id: string) => world.block(id, pat),
      (id: string) => world.deleteAccount(id),
    ]) {
      const id = await world.addPerson("Lee");
      await world.favor(pat, id);
      assert.equal(await world.outcome("postQuest", postOf(favoritesFirst(id))), "ok");
      await spoil(id);
      const post = postOf(favoritesFirst(id));
      assert.equal(await world.outcome("postQuest", post), "worker_unavailable");
    }
  },
  picksPeople,
);

await postingTest(
  "a repeating job keeps its regulars in order",
  async (world) => {
    const { db, pat, sam } = world;
    const lee = await world.addPerson("Lee");
    await world.favor(pat, sam);
    assert.equal(
      await world.outcome("postQuest", postOf(regularsOf(sam, lee))),
      "worker_unavailable",
    );
    assert.equal(await db.questRepeat.count(), 0);
    await world.favor(pat, lee);
    const id = await world.post(regularsOf(lee, sam));
    const { repeat, regularResponseHours } = await db.quest.findUniqueOrThrow({
      where: { id },
      include: { repeat: { include: { regulars: { orderBy: { position: "asc" } } } } },
    });
    assert.deepEqual(
      [repeat?.rule, repeat?.posterId, repeat?.endedAt],
      ["every_two_weeks", pat, null],
    );
    assert.deepEqual(
      repeat?.regulars.map(({ workerId }) => workerId),
      [lee, sam],
    );
    assert.equal(regularResponseHours, 24);
  },
  picksPeople,
);

await postingTest(
  "one favorite can get the first look",
  async (world) => {
    await world.favor(world.pat, world.sam);
    const id = await world.post(favoritesFirst(world.sam));
    const saved = await world.db.quest.findUniqueOrThrow({ where: { id } });
    assert.deepEqual([saved.directedToId, saved.favoritesHeadStartHours], [world.sam, 3]);
  },
  picksPeople,
);

await postingTest("favorites first and repeating jobs are refused while off", async (world) => {
  await world.favor(world.pat, world.sam);
  const counts = async () => [await world.db.quest.count(), await world.db.questRepeat.count()];
  const before = await counts();
  const off: [SentQuest, string][] = [
    [favoritesFirst(null), "Favorites first isn’t ready yet. Post it to everyone nearby instead."],
    [
      favoritesFirst(world.sam),
      "Favorites first isn’t ready yet. Post it to everyone nearby instead.",
    ],
    ...([paid, helpRequest] as const).flatMap((quest) =>
      (["weekly", "every_two_weeks", "monthly"] as const).map((repeats): [SentQuest, string] => [
        { ...quest, repeats },
        "Repeating jobs aren’t ready yet. Post it as a one-time job instead.",
      ]),
    ),
    [regularsOf(world.sam), "Repeating jobs aren’t ready yet. Post it as a one-time job instead."],
  ];
  for (const [quest, words] of off) {
    const { code, message } = await world.send("postQuest", postOf(quest));
    assert.deepEqual([code, message], ["bad_input", words]);
  }
  assert.deepEqual(await counts(), before);
});

for (const [on, allowed, refused] of [
  ["favorites", favoritesFirst(null), { ...paid, repeats: "weekly" }],
  ["regulars", { ...paid, repeats: "weekly" }, favoritesFirst(null)],
] as const) {
  await postingTest(
    `the ${on} switch opens only its own choices`,
    async (world) => {
      await world.favor(world.pat, world.sam);
      assert.equal(await world.outcome("postQuest", postOf(allowed)), "ok");
      assert.equal(await world.outcome("postQuest", postOf(refused)), "bad_input");
    },
    { video: false, [on]: true },
  );
}
