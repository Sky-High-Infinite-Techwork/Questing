// What the check remembers: its answers, an admin's yes, and how often it asked the outside service.
import assert from "node:assert/strict";
import { test } from "node:test";

import sharp from "sharp";

import { type ContentCheckSetup, mostChecksAnHour, startDeadline } from "./service.ts";
import { makeCheckTest, makePicture, numberOf, type World } from "../../../tests/content-check.ts";

const hour = 60 * 60_000;
const day = 24 * hour;
const fine = { answer: "fine" };
const title = { field: "title", text: "Mow the lawn" };
const notes = { field: "description", text: "Two acres" };
const checkTest = makeCheckTest(test);

const codeOf = (answer: Awaited<ReturnType<World["check"]>>) =>
  answer.answer === "fine" ? "fine" : answer.failure.code;
/** An admin lets everything up. */
const letUp = ({ db, worker }: World) =>
  db.contentCheck.updateMany({
    data: { letUp: true, lookedAt: new Date(), lookedById: worker.id },
  });

await checkTest("the same refused words get the same no, without asking again", async (world) => {
  const { moderation, worker, check } = world;
  moderation.words = { hate: 1 };
  const first = await check([title, notes]);
  moderation.words = {};
  // Spaces, capitals and the order of the boxes don't make them new.
  const again = [notes, { field: "title", text: "  mow  the LAWN " }];
  assert.deepEqual(await check(again), first);
  assert.equal(moderation.asked.length, 1);
  // Changed words, and another person's same words, are read for themselves.
  assert.deepEqual(await check([title, { ...notes, text: "One acre" }]), fine);
  assert.deepEqual(await check([title, notes], [], { as: worker.id }), fine);
  assert.equal(moderation.asked.length, 3);
});

await checkTest("our own list refuses by itself, and nothing goes out", async (world) => {
  const { db, moderation, agree, check } = world;
  moderation.leavesOurServer = true;
  await agree(null);
  assert.equal(
    codeOf(await check([{ field: "title", text: "Get me cocaine" }])),
    "words_not_allowed",
  );
  assert.deepEqual(moderation.asked, []);
  assert.equal(await db.moderationCall.count(), 0);
});

await checkTest("an admin's yes is for that box only, and a fixed one is read", async (world) => {
  const { moderation, check } = world;
  moderation.words = { illegal: 1 };
  assert.equal(codeOf(await check([title, notes])), "words_not_allowed");
  await letUp(world);
  assert.deepEqual(await check([title, notes]), fine);
  assert.equal(moderation.asked.length, 1);

  moderation.words = {};
  assert.deepEqual(await check([{ ...title, text: "Mow the lawns" }, notes]), fine);
  assert.deepEqual(moderation.asked.slice(1), ["Mow the lawns"]);
});

await checkTest("a yes to a name is no yes to the same word in a post", async (world) => {
  const { db, poster, moderation, check } = world;
  moderation.words = { hate: 1 };
  await check([title]);
  await letUp(world);
  await db.contentCheck.updateMany({ data: { place: "name" } });
  assert.equal(codeOf(await check([title])), "words_not_allowed");
  assert.equal(await db.contentCheck.count({ where: { accountId: poster.id } }), 2);
});

await checkTest("words it isn't sure of go on the admin list once", async (world) => {
  const { db, moderation, check } = world;
  moderation.words = { violence: 0.5 };
  assert.deepEqual(await check([title]), fine);
  assert.deepEqual(await check([title]), fine);
  const [look, ...others] = await db.contentCheck.findMany();
  assert.deepEqual(others, []);
  assert.deepEqual([look?.answer, look?.letUp, look?.words], ["not_sure", null, [title]]);
});

await checkTest(
  "what our list isn't sure of stays so when the service says fine",
  async (world) => {
    const { db, check } = world;
    assert.deepEqual(await check([{ field: "title", text: "Clean my rifle" }]), fine);
    assert.equal((await db.contentCheck.findFirstOrThrow()).answer, "not_sure");
  },
);

await checkTest("a message for help goes up without a yes or a service", async (world) => {
  const { db, moderation, offline, check } = world;
  const hurt = { field: "message", text: "I'm hurt" };
  moderation.leavesOurServer = true;
  assert.deepEqual(await check([hurt], [], { place: "message" }), fine);
  assert.deepEqual(moderation.asked, []);
  moderation.leavesOurServer = false;
  offline.add("moderation");
  const again = { field: "message", text: "Call 911" };
  assert.deepEqual(await check([again], [], { place: "message" }), fine);
  const looks = await db.contentCheck.findMany({ select: { answer: true, callForHelp: true } });
  assert.deepEqual(looks, Array(2).fill({ answer: "not_sure", callForHelp: true }));

  // It is only for chat, and not for a threat beside it.
  assert.equal(codeOf(await check([hurt])), "not_checked_yet");
  const threat = { field: "message", text: "Call 911. I will kill you" };
  assert.equal(codeOf(await check([threat], [], { place: "message" })), "words_not_allowed");
});

await checkTest("the same photo is known again, also as another file", async (world) => {
  const { db, moderation, addPhoto, worker, pass, check, take } = world;
  const first = await addPhoto();
  moderation.photo = { sexual: 1 };
  assert.equal(codeOf(await check([], [first.id])), "photo_not_allowed");
  moderation.photo = {};
  pass(day);
  const copy = await addPhoto({ content: first.content });
  assert.equal(codeOf(await check([], [copy.id])), "photo_not_allowed");
  assert.equal(codeOf(await check([], [first.id])), "photo_not_allowed");
  assert.equal(moderation.asked.length, 1);
  const noes = await db.contentCheck.findMany({ where: { answer: "no" } });
  assert.equal(noes.length, 2);
  // Sending it again doesn't make the no last longer.
  assert.deepEqual(noes[0]?.answeredAt, noes[1]?.answeredAt);

  await letUp(world);
  assert.deepEqual(await check([], [first.id, copy.id]), fine);
  assert.equal(moderation.asked.length, 1);
  assert.equal(await take(first.id, "must_have_passed"), true);
  assert.equal(await take(copy.id, "must_have_passed"), true);

  // The answers were about this person's photo. Somebody else's copy is looked at.
  const theirs = await addPhoto({ ownerId: worker.id, content: first.content });
  assert.deepEqual(await check([], [theirs.id], { as: worker.id }), fine);
  assert.equal(moderation.asked.length, 2);
});

await checkTest(
  "a photo held for a legal report never goes out again, from anyone",
  async (world) => {
    const { db, moderation, addPhoto, poster, worker, check, take } = world;
    const photo = await addPhoto();
    await check([], [photo.id]);
    await db.contentCheck.update({
      where: { fileId: photo.id },
      data: { heldAt: new Date(), heldById: worker.id },
    });
    moderation.asked.length = 0;
    assert.equal(await take(photo.id, "must_have_passed"), false);
    assert.equal(codeOf(await check([], [photo.id])), "photo_not_allowed");
    for (const owner of [poster, worker]) {
      const copy = await addPhoto({ ownerId: owner.id, content: photo.content });
      assert.equal(codeOf(await check([], [copy.id], { as: owner.id })), "photo_not_allowed");
      const saved = await db.contentCheck.findUniqueOrThrow({ where: { fileId: copy.id } });
      assert.equal(saved.urgent, true);
    }
    assert.deepEqual(moderation.asked, []);
  },
);

await checkTest("photos beside words about a child and sex never go out", async (world) => {
  const { db, moderation, addPhoto, check, take } = world;
  const photo = await addPhoto();
  const words = [{ field: "title", text: "Child porn for sale" }];
  assert.equal(codeOf(await check(words, [photo.id])), "words_not_allowed");
  assert.deepEqual(moderation.asked, []);
  assert.equal(await db.contentCheck.count({ where: { urgent: true } }), 2);
  assert.equal(codeOf(await check([], [photo.id])), "photo_not_allowed");

  // The same when the service is the one that hears it, and for the saved no after that.
  const [second, third] = [await addPhoto(), await addPhoto()];
  moderation.words = { sexual_minors: 1 };
  assert.equal(codeOf(await check([title], [second.id])), "words_not_allowed");
  assert.equal(codeOf(await check([title], [third.id])), "words_not_allowed");
  assert.deepEqual(moderation.asked, [title.text]);
  for (const { id } of [photo, second, third]) {
    assert.equal(await take(id, "must_have_passed"), false);
    assert.equal((await db.contentCheck.findUniqueOrThrow({ where: { fileId: id } })).urgent, true);
  }
});

await checkTest("the service sees a smaller copy, with no hidden details", async (world) => {
  const { moderation, addPhoto, check } = world;
  const large = await addPhoto({ content: await makePicture(7, 3000, 2000) });
  assert.deepEqual(await check([], [large.id]), fine);
  const [sent = ""] = moderation.asked;
  assert.ok(typeof sent !== "string");
  const { width, height, format, exif } = await sharp(sent).metadata();
  assert.deepEqual([width, height, format, exif], [1024, 683, "jpeg", undefined]);
  assert.equal(await numberOf(sent), 7);
});

await checkTest("a photo that can't be opened has to be sent again", async (world) => {
  const { db, moderation, addPhoto, check } = world;
  const broken = await addPhoto({ content: new TextEncoder().encode("not a photo") });
  assert.equal(codeOf(await check([], [broken.id])), "file_missing");
  assert.deepEqual(moderation.asked, []);
  assert.equal(await db.contentCheck.count(), 0);
});

await checkTest("the hourly limit holds the item, and an outage uses none of it", async (world) => {
  const { db, poster, worker, moderation, offline, addPhoto, pass, check, setup } = world;
  const calls = (count: number, answered: boolean) =>
    db.moderationCall.createMany({
      data: Array.from({ length: count }, () => ({
        accountId: poster.id,
        calledAt: setup.clock(),
        answered,
      })),
    });
  offline.add("moderation");
  assert.equal(codeOf(await check([title])), "not_checked_yet");
  offline.clear();
  await calls(200, false);
  await calls(mostChecksAnHour - 1, true);

  // Two photos don't fit any more, and one does.
  const [one, two] = [await addPhoto(), await addPhoto()];
  assert.equal(codeOf(await check([], [one.id, two.id])), "not_checked_yet");
  assert.deepEqual(moderation.asked, []);
  assert.deepEqual(await check([], [one.id]), fine);
  assert.equal(codeOf(await check([title])), "not_checked_yet");
  assert.deepEqual(await check([title], [], { as: worker.id }), fine);
  pass(hour + 1);
  assert.deepEqual(await check([title], [two.id]), fine);
});

await checkTest(
  "without its secret key nothing typed can be checked, so it waits",
  async (world) => {
    const { moderation, check } = world;
    assert.equal(codeOf(await check([title], [], { wordKey: undefined })), "not_checked_yet");
    assert.deepEqual(moderation.asked, []);
  },
);

await checkTest("two taps at once save one answer", async (world) => {
  const { db, addPhoto, check } = world;
  const photo = await addPhoto();
  assert.deepEqual(await Promise.all([check([], [photo.id]), check([], [photo.id])]), [fine, fine]);
  assert.equal(await db.contentCheck.count(), 1);
});

await checkTest(
  "a photo beside urgent words is stopped also when it can't be read in time",
  async (world) => {
    const { db, services, moderation, addPhoto, check, take } = world;
    const photo = await addPhoto();
    moderation.words = { sexual_minors: 1 };
    const store = { ...services.files, read: () => new Promise<never>(() => undefined) };
    assert.equal(
      codeOf(await check([title], [photo.id], { store, waitMs: 50 })),
      "not_checked_yet",
    );
    let saved = null;
    while (!saved) saved = await db.contentCheck.findUnique({ where: { fileId: photo.id } });
    assert.deepEqual([saved.answer, saved.urgent, saved.fileMark], ["no", true, null]);
    assert.equal(await take(photo.id, "must_have_passed"), false);
  },
);

await checkTest("a passed answer that vanishes during the check is no fine", async (world) => {
  const { db, services, addPhoto, check } = world;
  const [old, fresh] = [await addPhoto(), await addPhoto()];
  assert.deepEqual(await check([], [old.id]), fine);
  const moderation = {
    ...services.moderation,
    scorePhoto: async (photo: Uint8Array) => {
      await db.contentCheck.delete({ where: { fileId: old.id } });
      return services.moderation.scorePhoto(photo);
    },
  };
  assert.equal(codeOf(await check([], [old.id, fresh.id], { moderation })), "not_checked_yet");
});

await checkTest("a photo the store has lost waits, and nothing is saved", async (world) => {
  const { db, moderation, stored, addPhoto, check } = world;
  const photo = await addPhoto();
  stored.clear();
  assert.equal(codeOf(await check([], [photo.id])), "not_checked_yet");
  assert.deepEqual(moderation.asked, []);
  assert.equal(await db.contentCheck.count(), 0);
});

await checkTest("a no says which kind it is in the log, and never the words", async (world) => {
  const { db, moderation, logged, check } = world;
  moderation.words = { hate: 1 };
  await check([title]);
  const { reason } = await db.contentCheck.findFirstOrThrow();
  assert.ok(reason);
  const log = logged.join("\n");
  assert.ok(log.includes(`Checked words: no (${reason}) in `), log);
  assert.ok(!log.includes(title.text));
});

test("one check takes 5 seconds at most", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const deadline = startDeadline({} as ContentCheckSetup);
  const ended = assert.rejects(deadline.within(new Promise(() => undefined)), /took too long/);
  t.mock.timers.tick(4_999);
  deadline.mustBeOpen();
  t.mock.timers.tick(1);
  assert.throws(() => {
    deadline.mustBeOpen();
  }, /took too long/);
  await ended;
});
