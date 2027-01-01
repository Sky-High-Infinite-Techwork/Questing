// Edits quests through the real entry point, on a real database.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { alwaysNeedsBackgroundCheck, jobTypes } from "@questing/shared/job-types";

import {
  favoritesFirst,
  helpRequest,
  hire,
  hour,
  load,
  offer,
  paidJob,
  picksPeople,
  postingTest,
  raceTest,
  regularsOf,
  told,
  type SentQuest,
  type World,
} from "../../../tests/posting.ts";

const read = async (world: World, questId: string) =>
  (await load(world, "loadMyPost", { questId })).quest;
const edit = (world: World, questId: string, quest: SentQuest, as = world.pat) =>
  world.outcome("editQuest", { questId, quest }, as);
const asksVideo = { ...paidJob, proof: { ...paidJob.proof, video: true } };
const pricier = { ...paidJob, payCents: 9000 };

/** Fails if the edit wrote anything at all. */
async function staysTheSame(world: World, questId: string, run: () => Promise<void>) {
  const look = () =>
    world.db.$queryRaw`SELECT q.xmin::text, q.* FROM "Quest" q WHERE q."id" = ${questId}::uuid`;
  const before = await look();
  await run();
  assert.deepEqual(await look(), before);
}

await postingTest(
  "a poster can change everything but the kind before a hire",
  async (world) => {
    const questId = await world.post(paidJob);
    const { createdAt } = await world.db.quest.findUniqueOrThrow({ where: { id: questId } });
    await world.favor(world.pat, world.sam);
    world.pass(hour);
    const changed: SentQuest = {
      ...favoritesFirst(world.sam),
      title: "Stack the firewood",
      description: "",
      jobType: jobTypes[1],
      payCents: 2500,
      payUnit: "hour",
      startsAt: "2027-01-06T16:00:00.000Z",
      endsAt: "2027-01-06T17:00:00.000Z",
      place: { ...paidJob.place, address: "2 Test Street", town: "Thayne", latitude: 42.92 },
      hiring: { mode: "first_come", claimRangeMinutes: 5 },
      proof: { photos: false, video: false, note: false },
      needsCheck: true,
      materials: "worker_buys",
      workerMaterialsAllowed: true,
      tools: [
        { name: "Gloves", source: "worker_brings" },
        { name: "Rake", source: "poster_has" },
      ],
      dontShowcase: true,
    };
    assert.equal(await edit(world, questId, changed), "ok");
    assert.deepEqual(await read(world, questId), changed);
    const saved = await world.db.quest.findUniqueOrThrow({ where: { id: questId } });
    assert.deepEqual([saved.status, saved.createdAt], ["open", createdAt]);

    assert.equal(await edit(world, questId, helpRequest), "kind_cannot_change");
    assert.deepEqual(await read(world, questId), changed);
  },
  picksPeople,
);

await postingTest("someone else's quest looks the same as one that never was", async (world) => {
  const questId = await world.post(paidJob);
  await world.verify(world.sam);
  await staysTheSame(world, questId, async () => {
    const theirs = await world.send("editQuest", { questId, quest: pricier }, world.sam);
    const missing = { questId: randomUUID(), quest: pricier };
    assert.equal(theirs.code, "not_found");
    assert.deepEqual(theirs, await world.send("editQuest", missing, world.sam));
  });
});

await postingTest(
  "the terms lock at the hire, and a finished quest stays as it was",
  async (world) => {
    const { db } = world;
    const questId = await world.post(paidJob);
    await hire(world, questId, "booked");
    assert.equal(await edit(world, questId, pricier), "already_hired");
    for (const status of ["on_the_way", "working", "proof_sent", "fix_asked", "dispute"] as const) {
      await db.quest.update({ where: { id: questId }, data: { status } });
      assert.equal(await edit(world, questId, pricier), "already_hired", status);
    }
    await db.quest.update({ where: { id: questId }, data: { status: "private" } });
    assert.equal(await edit(world, questId, pricier), "already_hired");
    await db.quest.update({ where: { id: questId }, data: { hiredWorkerId: null } });
    assert.equal(await edit(world, questId, pricier), "ok");
    assert.equal((await db.quest.findUniqueOrThrow({ where: { id: questId } })).status, "private");
    for (const status of ["done", "canceled"] as const) {
      await db.quest.update({ where: { id: questId }, data: { status } });
      assert.equal(await edit(world, questId, paidJob), "quest_closed");
    }
    assert.deepEqual(await read(world, questId), pricier);
  },
);

await postingTest("an edit that changes nothing writes nothing", async (world) => {
  const questId = await world.post(paidJob);
  const same = {
    ...paidJob,
    startsAt: "2027-01-05T16:00:00Z",
    tools: paidJob.tools.toReversed(),
  };
  await staysTheSame(world, questId, async () => {
    assert.equal(await edit(world, questId, paidJob), "ok");
    assert.equal(await edit(world, questId, same), "ok");
  });
});

await postingTest(
  "a changed part is checked like a new post",
  async (world) => {
    const questId = await world.post(paidJob);
    const { place } = paidJob;
    await staysTheSame(world, questId, async () => {
      const refused: [SentQuest, string][] = [
        [{ ...paidJob, place: { ...place, town: "Jackson" } }, "outside_area"],
        [{ ...paidJob, startsAt: "2027-01-04T18:00:00Z" }, "starts_in_past"],
        [{ ...paidJob, jobType: "Juggling" }, "bad_input"],
        [asksVideo, "bad_input"],
        [favoritesFirst(world.sam), "worker_unavailable"],
        [favoritesFirst(null), "worker_unavailable"],
        [regularsOf(world.sam), "worker_unavailable"],
      ];
      for (const [quest, code] of refused) assert.equal(await edit(world, questId, quest), code);
    });
  },
  picksPeople,
);

await postingTest(
  "parts that stay the same are not checked again",
  async (world) => {
    await world.favor(world.pat, world.sam);
    const quest = favoritesFirst(world.sam);
    const questId = await world.post(quest);
    await world.deleteAccount(world.sam);
    world.pass(48 * hour);
    // The list of kinds of work can change after a quest was saved.
    await world.db.quest.update({ where: { id: questId }, data: { jobType: "Lamp lighting" } });
    const later = { ...quest, jobType: "Lamp lighting", payCents: 9000 };
    assert.equal(await edit(world, questId, later), "ok");
    assert.deepEqual(await read(world, questId), later);
    assert.equal(await edit(world, questId, { ...later, jobType: jobTypes[0] }), "ok");
  },
  picksPeople,
);

await postingTest(
  "a job that already asked for a video keeps it until it's taken off",
  async (world) => {
    const questId = await world.post(paidJob);
    await world.db.quest.update({ where: { id: questId }, data: { asksVideo: true } });
    assert.deepEqual(await read(world, questId), asksVideo);

    const changed = { ...asksVideo, payCents: 9000, proof: { ...asksVideo.proof, photos: false } };
    assert.equal(await edit(world, questId, changed), "ok");
    assert.deepEqual(await read(world, questId), changed);

    assert.equal(await edit(world, questId, paidJob), "ok");
    assert.equal(await edit(world, questId, asksVideo), "bad_input");
    assert.deepEqual(await read(world, questId), paidJob);
  },
);

await postingTest(
  "a job can ask for a video once video is switched on",
  async (world) => {
    assert.deepEqual(await read(world, await world.post(asksVideo)), asksVideo);

    const questId = await world.post(paidJob);
    assert.equal(await edit(world, questId, asksVideo), "ok");
    assert.deepEqual(await read(world, questId), asksVideo);
  },
  { video: true },
);

await postingTest(
  "while someone's offer waits, the terms it rests on can't change",
  async (world) => {
    const { db } = world;
    const questId = await world.post(paidJob);
    await offer(world, questId, 6000);
    const care = jobTypes.find(alwaysNeedsBackgroundCheck) ?? assert.fail();
    const fixed: SentQuest[] = [
      { ...paidJob, payUnit: "hour" },
      { ...paidJob, needsCheck: true },
      { ...paidJob, jobType: care },
      // Last, because a first come quest can't go back.
      { ...paidJob, hiring: { mode: "first_come", claimRangeMinutes: 10 } },
    ];
    await staysTheSame(world, questId, async () => {
      for (const quest of fixed) assert.equal(await edit(world, questId, quest), "offers_waiting");
    });
    const open = { ...pricier, hiring: { mode: "apply", counterOffersAllowed: true } } as const;
    assert.equal(await edit(world, questId, open), "ok");
    const [waiting] = await db.offer.findMany();
    assert.deepEqual([waiting?.amountCents, waiting?.status], [6000, "waiting"]);

    await db.offer.updateMany({ data: { status: "withdrawn" } });
    for (const quest of fixed) assert.equal(await edit(world, questId, quest), "ok");
  },
);

await postingTest("a first come quest stays first come, whoever has offered", async (world) => {
  const firstCome = (claimRangeMinutes: number | null) =>
    ({ ...paidJob, hiring: { mode: "first_come", claimRangeMinutes } }) satisfies SentQuest;
  const questId = await world.post(paidJob);
  assert.equal(await edit(world, questId, firstCome(10)), "ok");
  for (const hasOffer of [false, true]) {
    if (hasOffer) await offer(world, questId);
    await staysTheSame(world, questId, async () => {
      const { code, message } = await world.send("editQuest", { questId, quest: pricier });
      assert.deepEqual(
        [code, message],
        [
          "first_come_stays",
          "This stays first come, first served. To change it, cancel this quest and post a new one.",
        ],
      );
      // Paid or help is the first thing it can't change.
      assert.equal(await edit(world, questId, helpRequest), "kind_cannot_change");
    });
  }
  assert.equal(await edit(world, questId, firstCome(null)), "ok");
  assert.equal(await edit(world, questId, { ...firstCome(15), payCents: 9000 }), "ok");
  assert.deepEqual(await read(world, questId), { ...firstCome(15), payCents: 9000 });
});

await postingTest("an edit tells everyone whose offer waits, once", async (world) => {
  const { db, pat, sam } = world;
  const [lee, gone, stranger] = [
    await world.addPerson("Lee"),
    await world.addPerson("Gone"),
    await world.addPerson("Ana"),
  ];
  const questId = await world.post(paidJob);
  await offer(world, questId, 6000);
  await offer({ ...world, sam: lee }, questId);
  await offer({ ...world, sam: gone }, questId);
  await db.offer.updateMany({ where: { workerId: gone }, data: { status: "withdrawn" } });
  const other = await world.post(paidJob);
  await offer({ ...world, sam: stranger }, other);

  const renamed = { ...pricier, title: "Stack the firewood" };
  assert.equal(await edit(world, questId, renamed), "ok");
  const news = (title: string) => ({
    kind: "quest_changed",
    questId,
    line: `Pat changed “${title}”. Check the pay and time.`,
  });
  for (const id of [sam, lee]) assert.deepEqual(await told(world, id), [news(paidJob.title)]);
  for (const id of [pat, gone, stranger]) assert.deepEqual(await told(world, id), []);
  assert.equal(await db.job.count({ where: { kind: "send_push" } }), 2);

  // The same edit again changes nothing, and one that is refused saves nothing.
  assert.equal(await edit(world, questId, renamed), "ok");
  assert.equal(await edit(world, questId, { ...renamed, payUnit: "hour" }), "offers_waiting");
  assert.equal(await db.notification.count(), 2);

  assert.equal(await edit(world, questId, paidJob), "ok");
  assert.deepEqual(await told(world, sam), [news(paidJob.title), news(renamed.title)]);
});

await postingTest("a retry of an edit whose answer got lost tells nobody again", async (world) => {
  const { db, pat, newRequest } = world;
  const questId = await world.post(paidJob);
  await offer(world, questId);
  const headers = newRequest();
  const send = (quest: SentQuest, sameHeaders = newRequest()) =>
    world.send("editQuest", { questId, quest }, pat, sameHeaders);
  const first = await send(pricier, headers);
  assert.ok((await send(paidJob)).ok);
  assert.deepEqual(await send(pricier, headers), first);
  assert.equal(await db.notification.count(), 2);
});

await postingTest("a block or a deleted account keeps an edit quiet", async (world) => {
  const { db, pat, sam } = world;
  const questId = await world.post(paidJob);
  const lee = await world.addPerson("Lee");
  const gone = await world.addPerson("Gone");
  await offer(world, questId);
  await offer({ ...world, sam: lee }, questId);
  await offer({ ...world, sam: gone }, questId);
  await world.block(pat, sam);
  await world.block(lee, pat);
  await world.deleteAccount(gone);
  assert.equal(await edit(world, questId, pricier), "ok");
  assert.equal(await db.notification.count(), 0);

  await db.blockedPerson.deleteMany({ where: { blockerId: pat } });
  assert.equal(await edit(world, questId, paidJob), "ok");
  assert.deepEqual(
    (await db.notification.findMany()).map(({ accountId }) => accountId),
    [sam],
  );
});

await postingTest(
  "a repeating job keeps its rows when it changes, ends or starts again",
  async (world) => {
    const { db, pat, sam } = world;
    const lee = await world.addPerson("Lee");
    for (const id of [sam, lee]) await world.favor(pat, id);
    const questId = await world.post(regularsOf(sam, lee));
    const look = async () => {
      const repeat = await db.questRepeat.findFirstOrThrow({
        include: { regulars: { orderBy: { position: "asc" } } },
      });
      const current = repeat.regulars.filter(({ endedAt }) => endedAt === null);
      return {
        id: repeat.id,
        rule: repeat.rule,
        isOver: repeat.endedAt !== null,
        current: current.map(({ workerId }) => workerId),
        kept: repeat.regulars.length,
      };
    };
    const { id } = await look();
    const start = { id, rule: "every_two_weeks", isOver: false, current: [sam, lee], kept: 2 };
    assert.deepEqual(await look(), start);

    assert.equal(await edit(world, questId, { ...regularsOf(lee), repeats: "monthly" }), "ok");
    assert.deepEqual(await look(), { ...start, rule: "monthly", current: [lee] });

    assert.equal(await edit(world, questId, paidJob), "ok");
    assert.deepEqual(await look(), { ...start, rule: "monthly", isOver: true, current: [] });
    assert.deepEqual(await read(world, questId), paidJob);

    assert.equal(await edit(world, questId, regularsOf(lee, sam)), "ok");
    assert.deepEqual(await look(), { ...start, current: [lee, sam] });
    assert.equal(await db.questRepeat.count(), 1);
  },
  picksPeople,
);

await postingTest(
  "a pay change doesn't bring back regulars who ended",
  async (world) => {
    await world.favor(world.pat, world.sam);
    const quest = regularsOf(world.sam);
    const questId = await world.post(quest);
    await world.db.regular.updateMany({ data: { endedAt: new Date() } });
    assert.equal(await edit(world, questId, { ...quest, title: "Rake it all" }), "ok");
    assert.equal(await world.db.regular.count({ where: { endedAt: null } }), 0);
  },
  picksPeople,
);

await raceTest(
  "an edit and a hire at the same moment never change the hired terms",
  async (world) => {
    const { db, sam } = world;
    // Hires the way hiring will: lock the quest, look at it, then book it at the pay it saw.
    const hireNow = (questId: string) =>
      db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM "Quest" WHERE "id" = ${questId}::uuid FOR UPDATE`;
        const { payCents } = await tx.quest.findUniqueOrThrow({ where: { id: questId } });
        await tx.quest.update({
          where: { id: questId },
          data: { status: "booked", hiredWorkerId: sam },
        });
        return payCents;
      });
    for (let round = 0; round < 10; round += 1) {
      const questId = await world.post(paidJob);
      const [edited, agreed] = await Promise.all([edit(world, questId, pricier), hireNow(questId)]);
      const { payCents } = await db.quest.findUniqueOrThrow({ where: { id: questId } });
      assert.equal(payCents, agreed);
      assert.equal(edited, agreed === 9000 ? "ok" : "already_hired");
    }
  },
);

await raceTest("an offer being saved holds back an edit to its terms", async (world) => {
  const { db, sam } = world;
  const questId = await world.post(paidJob);
  const byTheHour: SentQuest = { ...paidJob, payUnit: "hour" };
  const edited = await db.$transaction(async (tx) => {
    await tx.offer.create({ data: { questId, workerId: sam, amountCents: 6000 } });
    const waiting = edit(world, questId, byTheHour);
    const first = await Promise.race([
      waiting,
      new Promise((resolve) => setTimeout(resolve, 300, "still waiting")),
    ]);
    assert.equal(first, "still waiting");
    return { waiting };
  });
  assert.equal(await edited.waiting, "offers_waiting");
});

await postingTest(
  "an edit can't add favorites first or a repeat while they're off, but can take them off",
  async (world) => {
    const { db, pat, sam } = world;
    await world.favor(pat, sam);
    const weekly = { ...paidJob, repeats: "weekly" } as const;
    const questId = await world.post(paidJob);
    await staysTheSame(world, questId, async () => {
      for (const quest of [favoritesFirst(null), favoritesFirst(sam), weekly, regularsOf(sam)]) {
        assert.equal(await edit(world, questId, quest), "bad_input");
      }
    });

    // Saved while the switch was on.
    const repeat = await db.questRepeat.create({ data: { posterId: pat, rule: "weekly" } });
    await db.quest.update({ where: { id: questId }, data: { repeatId: repeat.id } });
    assert.deepEqual(await read(world, questId), weekly);
    assert.equal(await edit(world, questId, { ...weekly, payCents: 9000 }), "ok");
    assert.equal(await edit(world, questId, paidJob), "ok");
    assert.equal(await edit(world, questId, weekly), "bad_input");
    assert.deepEqual(await read(world, questId), paidJob);
  },
);
