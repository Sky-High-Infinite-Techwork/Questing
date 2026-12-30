// Checks each limit on a post just inside and just outside it, through the real entry point.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import {
  helpRequest,
  load,
  paidJob,
  postingTest,
  type SentQuest,
  type World,
} from "../../../tests/posting.ts";

const messages = {
  hours: "A job runs between 5:00 AM and 11:00 PM on one day, for at least 30 minutes.",
  daysAhead: "Pick a day this month or next month.",
  claimRange: "Pick 5 to 30 minutes.",
  pay: "Pay starts at $10 for a job, or $8 an hour, and goes up to $99,999.",
};
const winter = "-07:00";
const summer = "-06:00";

/** A job from one time to another at the job, like "2027-01-05T05:00" in winter. */
function jobAt(start: string, end: string, offset = winter): SentQuest {
  const at = (time: string) => new Date(`${time}${offset}`).toISOString();
  return { ...paidJob, startsAt: at(start), endsAt: at(end) };
}
const allDay = (day: string, offset = winter) => jobAt(`${day}T05:00`, `${day}T23:00`, offset);

const paying = (payCents: number, payUnit: "job" | "hour"): SentQuest => ({
  ...paidJob,
  payCents,
  payUnit,
});
const claimedWithin = (claimRangeMinutes: number | null): SentQuest => ({
  ...paidJob,
  hiring: { mode: "first_come", claimRangeMinutes },
});

async function accepts(world: World, quests: readonly SentQuest[]) {
  for (const quest of quests) {
    const { ok, message } = await world.send("postQuest", { postKey: randomUUID(), quest });
    assert.ok(ok, `${message ?? ""} ${JSON.stringify(quest)}`);
  }
}

/** Every one is refused with the message, both as a new post and as an edit, and saves nothing. */
async function refuses(
  world: World,
  message: string,
  quests: readonly SentQuest[],
  savedId?: string,
) {
  const questId = savedId ?? (await world.post(paidJob));
  const look = () => world.db.$queryRaw`SELECT q.xmin::text, q.* FROM "Quest" q ORDER BY q."id"`;
  const before = await look();
  for (const quest of quests) {
    const refused = { ok: false, code: "bad_input", message };
    const posted = await world.send("postQuest", { postKey: randomUUID(), quest });
    const edited = await world.send("editQuest", { questId, quest });
    assert.deepEqual([posted, edited], [refused, refused], JSON.stringify(quest));
  }
  assert.deepEqual(await look(), before);
}

/** Moves the clock from where every posting test starts to a time at the job. */
const goTo = (world: World, time: string) => {
  world.pass(Date.parse(time) - Date.parse("2027-01-04T19:00:00Z"));
};

await postingTest("a job runs from 5:00 AM to 11:00 PM on one day", async (world) => {
  await accepts(world, [
    allDay("2027-01-05"),
    jobAt("2027-01-05T05:00", "2027-01-05T05:30"),
    jobAt("2027-01-05T22:30", "2027-01-05T23:00"),
  ]);
  await refuses(world, messages.hours, [
    jobAt("2027-01-05T04:59", "2027-01-05T09:00"),
    jobAt("2027-01-05T04:59:59.999", "2027-01-05T09:00"),
    jobAt("2027-01-05T20:00", "2027-01-05T23:01"),
    jobAt("2027-01-05T20:00", "2027-01-05T23:00:00.001"),
    jobAt("2027-01-05T20:00", "2027-01-06T00:00"),
    jobAt("2027-01-05T22:00", "2027-01-06T06:00"),
    jobAt("2027-01-05T09:00", "2027-01-06T10:00"),
    // The same day of the next month is still another day.
    jobAt("2027-01-05T09:00", "2027-02-05T10:00"),
    jobAt("2027-01-05T09:00", "2027-01-05T09:29"),
  ]);
});

await postingTest("a job is this month or next month, on the job's calendar", async (world) => {
  const questId = await world.post(paidJob);
  await accepts(world, [allDay("2027-01-31"), allDay("2027-02-28")]);
  await refuses(world, messages.daysAhead, [allDay("2027-03-01"), allDay("2028-01-05")]);

  // It is already February in most of the world, but not where the job is.
  goTo(world, `2027-01-31T23:59:59${winter}`);
  await refuses(world, messages.daysAhead, [allDay("2027-03-01")], questId);
  world.pass(1000);
  await accepts(world, [allDay("2027-03-01"), allDay("2027-03-31", summer)]);
  await refuses(world, messages.daysAhead, [allDay("2027-04-01", summer)], questId);
});

await postingTest("next month can be in the next year", async (world) => {
  const questId = await world.post(paidJob);
  goTo(world, `2027-12-10T12:00${winter}`);
  await accepts(world, [allDay("2028-01-31")]);
  await refuses(world, messages.daysAhead, [allDay("2028-02-01")], questId);
});

await postingTest("the hours hold on both days the clocks change", async (world) => {
  const questId = await world.post(paidJob);
  const early = (day: string, offset: string) => jobAt(`${day}T04:59`, `${day}T09:00`, offset);
  const late = (day: string, offset: string) => jobAt(`${day}T20:00`, `${day}T23:01`, offset);

  goTo(world, `2027-03-10T12:00${winter}`);
  await accepts(world, [allDay("2027-03-13", winter), allDay("2027-03-14", summer)]);
  const spring = [early("2027-03-14", summer), late("2027-03-14", summer)];
  await refuses(world, messages.hours, spring, questId);

  world.pass(Date.parse(`2027-11-01T12:00${summer}`) - Date.parse(`2027-03-10T12:00${winter}`));
  await accepts(world, [allDay("2027-11-06", summer), allDay("2027-11-07", winter)]);
  const fall = [early("2027-11-07", winter), late("2027-11-07", winter)];
  await refuses(world, messages.hours, fall, questId);
});

await postingTest("a server in another time zone reads the same hours and days", async (world) => {
  const own = process.env.TZ;
  try {
    for (const zone of ["Asia/Tokyo", "Pacific/Honolulu"]) {
      process.env.TZ = zone;
      await accepts(world, [allDay("2027-01-05"), allDay("2027-02-28")]);
      await refuses(world, messages.hours, [jobAt("2027-01-05T04:59", "2027-01-05T09:00")]);
      await refuses(world, messages.daysAhead, [allDay("2027-03-01")]);
    }
  } finally {
    if (own === undefined) delete process.env.TZ;
    else process.env.TZ = own;
  }
});

await postingTest(
  "pay is whole dollars, from $10 a job or $8 an hour, to $99,999",
  async (world) => {
    await accepts(world, [
      paying(1000, "job"),
      paying(9_999_900, "job"),
      paying(800, "hour"),
      paying(9_999_900, "hour"),
      helpRequest,
    ]);
    await refuses(world, messages.pay, [
      paying(900, "job"),
      paying(1050, "job"),
      paying(10_000_000, "job"),
      paying(700, "hour"),
      paying(850, "hour"),
      paying(10_000_000, "hour"),
    ]);
  },
);

await postingTest("a claim range is 5 to 30 minutes in steps of 5, or none", async (world) => {
  await accepts(world, [null, 5, 10, 15, 20, 25, 30].map(claimedWithin));
  await refuses(world, messages.claimRange, [4, 7, 31, 35].map(claimedWithin));
  // The shared shape already turns this one away.
  const quest = claimedWithin(0);
  assert.equal(await world.outcome("postQuest", { postKey: randomUUID(), quest }), "bad_input");
});

await postingTest("a limit is checked before the people picked", async (world) => {
  const nobody = { kind: "favorites_first", headStartHours: 3, workerId: null } as const;
  await refuses(world, messages.pay, [{ ...paying(900, "job"), audience: nobody }]);
});

await postingTest(
  "a post from before the limits opens, and other parts can change",
  async (world) => {
    const questId = await world.post(claimedWithin(10));
    const older = {
      ...paidJob,
      hiring: { mode: "first_come", claimRangeMinutes: 7 },
      payCents: 550,
      startsAt: "2027-01-05T10:00:00.000Z",
      endsAt: "2027-04-06T10:00:00.000Z",
    } satisfies SentQuest;
    await world.db.quest.update({
      where: { id: questId },
      data: {
        claimRangeMinutes: 7,
        payCents: 550,
        startsAt: older.startsAt,
        endsAt: older.endsAt,
      },
    });
    const read = async () => (await load(world, "loadMyPost", { questId })).quest;
    assert.deepEqual(await read(), older);

    const send = (quest: SentQuest) => world.send("editQuest", { questId, quest });
    const renamed = { ...older, title: "Rake the back yard" };
    assert.ok((await send(renamed)).ok);
    assert.deepEqual(await read(), renamed);

    // A part that does change has to fit.
    const changes: [Partial<Extract<SentQuest, { kind: "paid" }>>, string][] = [
      [{ endsAt: "2027-04-07T10:00:00.000Z" }, messages.hours],
      [{ payCents: 650 }, messages.pay],
      [{ payUnit: "hour" }, messages.pay],
      [{ hiring: { mode: "first_come", claimRangeMinutes: 8 } }, messages.claimRange],
    ];
    for (const [change, message] of changes) {
      assert.equal((await send({ ...renamed, ...change })).message, message);
    }
    assert.deepEqual(await read(), renamed);
    assert.ok((await send({ ...renamed, payCents: 1000 })).ok);
  },
);
