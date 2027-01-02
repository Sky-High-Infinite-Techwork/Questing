// What checkContent answers, exactly what it sends out, and that nobody's words reach the logs.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { setTimeout as wait } from "node:timers/promises";

import { photoType } from "@questing/shared/actions/files";
import { withoutHiddenDetails } from "@questing/shared/photo";

import { withTestDatabase } from "../../../tests/database.ts";
import { photoWithLocation } from "../../../tests/photo-with-location.ts";
import { fakeServices } from "../../../tests/services.ts";
import { sendTap } from "../actions/repeat/send-tap.ts";
import { fileJobs, takeFile } from "../files/files.ts";
import { runJobs } from "../jobs/run-jobs.ts";
import { chooseModeration } from "../services/moderation/moderation.ts";
import { contentCheckActions } from "./actions.ts";
import { agreementVersion, checkContent, type ContentCheckSetup } from "./check.ts";
import { rulesVersion } from "./rules.ts";

const day = 24 * 60 * 60_000;
const cleanPhoto = withoutHiddenDetails(photoWithLocation()) ?? new Uint8Array();
const title = { field: "title", text: "Mow the lawn" };
const fine = { answer: "fine" };

type Fixture = Parameters<Parameters<typeof withTestDatabase>[0]>[0];
type World = ReturnType<typeof makeWorld>;

function checkTest(name: string, run: (world: World) => Promise<void>, timeout = 60_000) {
  return test(name, { timeout }, (t) => withTestDatabase((fixture) => run(makeWorld(fixture, t))));
}

function makeWorld({ db, poster, worker }: Fixture, t: TestContext) {
  const logged: string[] = [];
  for (const method of ["error", "info"] as const) {
    t.mock.method(console, method, (...words: unknown[]) => void logged.push(words.join(" ")));
  }
  const { services, moderation, offline, stored } = fakeServices();
  let now = new Date("2027-01-04T19:00:00Z");
  const setup: ContentCheckSetup = {
    db,
    store: services.files,
    clock: () => now,
    moderation: services.moderation,
  };
  let photosMade = 0;
  return {
    db,
    poster,
    worker,
    logged,
    services,
    moderation,
    offline,
    stored,
    setup,
    check: (
      words: readonly { field: string; text: string }[],
      fileIds: readonly string[] = [],
      change: Partial<ContentCheckSetup> = {},
    ) =>
      checkContent(
        { ...setup, ...change },
        { accountId: poster.id, place: "post", words, fileIds },
      ),
    agree: async (version: number | null) => {
      now = new Date(now.getTime() + 1000);
      await db.checkAgreement.create({ data: { accountId: poster.id, version, answeredAt: now } });
    },
    /** A photo that got here. Each has its own bytes, so a test can tell which one was sent. */
    addPhoto: async (arrivedAt: Date | null = now) => {
      photosMade += 1;
      const storageKey = `photo-${String(photosMade)}`;
      const content = new Uint8Array([...cleanPhoto, photosMade]);
      stored.set(storageKey, content);
      const data = {
        ownerId: poster.id,
        storageKey,
        contentType: "image/jpeg",
        sizeBytes: content.length,
        createdAt: now,
        arrivedAt,
      };
      return { ...(await db.storedFile.create({ data })), content };
    },
    take: (id: string, check: Parameters<typeof takeFile>[1]["check"]) =>
      db.$transaction((tx) =>
        takeFile(tx, {
          id,
          ownerId: poster.id,
          questId: null,
          contentTypes: photoType.options,
          check,
          now,
        }),
      ),
    checkPhoto: async (as: string, input: object) =>
      sendTap(
        {
          db,
          clock: setup.clock,
          actions: contentCheckActions(setup),
          findPerson: (accountId) => Promise.resolve({ accountId, sessionId: "one" }),
        },
        { name: "checkPhoto", input, id: null, at: null, as },
      ),
    runJobsAfter: async (ms: number) => {
      now = new Date(now.getTime() + ms);
      await runJobs({ db, kinds: fileJobs(setup), clock: setup.clock });
    },
  };
}

await checkTest("fine words go up, and are neither saved nor logged", async (world) => {
  const { db, poster, logged, moderation, check } = world;
  const tools = { field: "tool", text: "  Rake " };
  assert.deepEqual(await check([title, { field: "description", text: " " }, tools]), fine);
  // One question with only the words: no box names, and nothing about the person.
  assert.deepEqual(moderation.asked, ["Mow the lawn\nRake"]);
  assert.equal(await db.contentCheck.count(), 0);
  const log = logged.join("\n");
  assert.match(log, /^Checked words: fine in \d+ ms, rules 1$/m);
  assert.ok(!/lawn|rake/i.test(log) && !log.includes(poster.id));
});

await checkTest("nothing to check is fine, without asking anyone", async (world) => {
  const { moderation, offline, check } = world;
  offline.add("moderation");
  moderation.leavesOurServer = true;
  assert.deepEqual(await check([{ field: "note", text: "  " }]), fine);
  assert.deepEqual(moderation.asked, []);
});

await checkTest("refused words say why, and their photo is never looked at", async (world) => {
  const { moderation, addPhoto, check, db } = world;
  const photo = await addPhoto();
  moderation.words = { illegal: 0.95 };
  assert.deepEqual(await check([title], [photo.id]), {
    answer: "refused",
    failure: {
      ok: false,
      code: "words_not_allowed",
      message: "It looks like it asks for something illegal or unsafe.",
    },
  });
  assert.deepEqual(moderation.asked, [title.text]);
  assert.equal(await db.contentCheck.count(), 0);
});

await checkTest("when it isn't sure, words go up and a photo stays back", async (world) => {
  const { moderation, addPhoto, check, take } = world;
  moderation.words = { violence: 0.5 };
  assert.deepEqual(await check([title]), fine);
  const photo = await addPhoto();
  moderation.photo = { violence: 0.5 };
  assert.deepEqual(await check([], [photo.id]), {
    answer: "refused",
    failure: {
      ok: false,
      code: "photo_not_allowed",
      message: "It looks like it shows something unsafe or not allowed.",
    },
  });
  assert.equal(await take(photo.id, "must_have_passed"), false);
});

await checkTest("a photo that passed can be used, and is never sent again", async (world) => {
  const { db, moderation, addPhoto, check, take } = world;
  const photo = await addPhoto();
  assert.equal(await take(photo.id, "must_have_passed"), false);
  assert.deepEqual(await check([], [photo.id, photo.id]), fine);
  assert.deepEqual(moderation.asked, [photo.content]);
  const saved = await db.contentCheck.findUniqueOrThrow({ where: { fileId: photo.id } });
  assert.equal(saved.answer, "fine");
  assert.equal(saved.rulesVersion, rulesVersion);
  assert.deepEqual(await check([], [photo.id]), fine);
  assert.equal(moderation.asked.length, 1);
  assert.equal(await take(photo.id, "must_have_passed"), true);
});

await checkTest("a section that accepts a photo unchecked has to say so", async (world) => {
  const { addPhoto, take } = world;
  const photo = await addPhoto();
  assert.equal(await take(photo.id, "must_have_passed"), false);
  assert.equal(await take(photo.id, "checked_after"), true);
  assert.equal(await take((await addPhoto()).id, "not_checked"), true);
  assert.equal(await take((await addPhoto(null)).id, "not_checked"), false);
});

await checkTest(
  "no answer means it waits, and only the photo that passed is kept",
  async (world) => {
    const { db, logged, services, offline, moderation, addPhoto, check } = world;
    const waiting = {
      answer: "waiting",
      failure: { ok: false, code: "not_checked_yet", message: "Waiting for sign-off" },
    };
    offline.add("moderation");
    assert.deepEqual(await check([title]), waiting);
    offline.clear();

    const [good, lost] = [await addPhoto(), await addPhoto()];
    const half = {
      moderation: {
        ...services.moderation,
        scorePhoto: (photo: Uint8Array) =>
          photo.at(-1) === good.content.at(-1)
            ? services.moderation.scorePhoto(photo)
            : Promise.reject(new Error(`no answer about ${title.text}`)),
      },
    };
    assert.deepEqual(await check([title], [good.id, lost.id], half), waiting);
    assert.deepEqual(
      (await db.contentCheck.findMany()).map(({ fileId }) => fileId),
      [good.id],
    );
    // The next try asks only about the other one.
    moderation.asked.length = 0;
    assert.deepEqual(await check([], [good.id, lost.id]), fine);
    assert.deepEqual(moderation.asked, [lost.content]);

    // An error can repeat what was sent, so its message is never logged.
    assert.ok(logged.some((line) => line.includes("can't answer")));
    assert.ok(!logged.join("\n").includes(title.text));
  },
);

await checkTest("a refused photo is an answer, even when another got none", async (world) => {
  const { services, addPhoto, check } = world;
  const [bad, lost] = [await addPhoto(), await addPhoto()];
  const answer = await check([], [lost.id, bad.id], {
    moderation: {
      ...services.moderation,
      scorePhoto: (photo) =>
        photo.at(-1) === bad.content.at(-1)
          ? Promise.resolve({ sexual: 1, violence: 0, self_harm: 0 })
          : Promise.reject(new Error("no answer")),
    },
  });
  assert.equal(answer.answer, "refused");
});

await checkTest("a service that never answers doesn't hold anyone up", async (world) => {
  const { services, check } = world;
  const never = () => new Promise<never>(() => undefined);
  const silent = { moderation: { ...services.moderation, scoreWords: never }, waitMs: 20 };
  const answer = await check([title], [], silent);
  assert.equal(answer.answer === "waiting" && answer.failure.code, "not_checked_yet");
});

await checkTest("without a service or a store, everything waits", async (world) => {
  const { addPhoto, check } = world;
  const live = { moderation: chooseModeration({ QUESTING_SITE: "live" }) };
  assert.equal((await check([title], [], live)).answer, "waiting");
  const photo = await addPhoto();
  assert.equal((await check([], [photo.id], { store: undefined })).answer, "waiting");
});

await checkTest("nothing leaves our server without a yes to the newest words", async (world) => {
  const { moderation, worker, db, addPhoto, agree, check } = world;
  const photo = await addPhoto();
  const asks = async () => {
    const answer = await check([title], [photo.id]);
    return answer.answer === "waiting" ? answer.failure.code : answer.answer;
  };
  moderation.leavesOurServer = true;
  assert.equal(await asks(), "check_not_agreed");
  // Someone else's yes isn't theirs.
  await db.checkAgreement.create({ data: { accountId: worker.id, version: agreementVersion } });
  assert.equal(await asks(), "check_not_agreed");
  await agree(agreementVersion + 1);
  assert.equal(await asks(), "check_not_agreed");
  await agree(null);
  assert.equal(await asks(), "check_not_agreed");
  assert.deepEqual(moderation.asked, []);

  await agree(agreementVersion);
  assert.equal(await asks(), "fine");
  assert.deepEqual(moderation.asked, [title.text, photo.content]);

  // Taking it back stops the next one.
  await agree(null);
  assert.equal(await asks(), "check_not_agreed");
  assert.equal(moderation.asked.length, 2);
});

await checkTest("a photo that isn't theirs, or didn't get here, is missing", async (world) => {
  const { db, worker, moderation, addPhoto, check } = world;
  const theirs = await addPhoto();
  await db.storedFile.update({ where: { id: theirs.id }, data: { ownerId: worker.id } });
  for (const { id } of [theirs, await addPhoto(null)]) {
    const answer = await check([title], [id]);
    assert.equal(answer.answer === "refused" && answer.failure.code, "file_missing");
  }
  assert.deepEqual(moderation.asked, []);
});

await checkTest("the app can check a photo before the person sends anything", async (world) => {
  const { db, poster, worker, moderation, stored, checkPhoto, take } = world;
  const file = await db.storedFile.create({
    data: {
      ownerId: poster.id,
      storageKey: "early",
      contentType: "image/jpeg",
      sizeBytes: cleanPhoto.length,
    },
  });
  const input = { fileId: file.id, place: "post", words: [title] };
  assert.equal((await checkPhoto(poster.id, input)).code, "file_missing");
  stored.set("early", cleanPhoto);
  assert.equal((await checkPhoto(worker.id, input)).code, "file_missing");

  moderation.words = { hate: 1 };
  assert.equal((await checkPhoto(poster.id, input)).code, "words_not_allowed");
  moderation.words = {};
  moderation.photo = { sexual: 1 };
  assert.equal((await checkPhoto(poster.id, input)).code, "photo_not_allowed");
  moderation.photo = {};
  assert.deepEqual((await checkPhoto(poster.id, input)).data, { fileId: file.id });
  assert.equal(await take(file.id, "must_have_passed"), true);
});

await checkTest("an unused photo goes after 7 days, unless an admin may need it", async (world) => {
  const { db, poster, worker, stored, addPhoto, check, runJobsAfter } = world;
  const [passed, refused, held] = [await addPhoto(), await addPhoto(), await addPhoto()];
  const urgent = await addPhoto();
  assert.deepEqual(await check([], [passed.id, held.id, urgent.id]), fine);
  await db.contentCheck.update({ where: { fileId: urgent.id }, data: { urgent: true } });
  const answered = { rulesVersion, answeredAt: new Date() };
  await db.contentCheck.create({
    data: {
      accountId: poster.id,
      place: "post",
      fileId: refused.id,
      answer: "no",
      reason: "photo_not_allowed",
      ...answered,
    },
  });
  await db.contentCheck.update({
    where: { fileId: held.id },
    data: { heldAt: new Date(), heldById: worker.id },
  });
  await runJobsAfter(8 * day);
  const left = await db.storedFile.findMany({ select: { id: true } });
  assert.deepEqual(left.map(({ id }) => id).sort(), [refused.id, held.id, urgent.id].sort());
  assert.equal(await db.contentCheck.count(), 3);
  assert.ok(!stored.has(passed.storageKey));
  assert.ok(stored.has(refused.storageKey));
});

/** What a check came to, in one word. */
const codeOf = (answer: Awaited<ReturnType<typeof checkContent>>) =>
  answer.answer === "fine" ? "fine" : answer.failure.code;

/** A wait that a test starts and ends by hand. */
function makeGate() {
  const reached = Promise.withResolvers<undefined>();
  const opened = Promise.withResolvers<undefined>();
  return {
    reached: reached.promise,
    open: () => {
      opened.resolve(undefined);
    },
    pass: async () => {
      reached.resolve(undefined);
      await opened.promise;
    },
  };
}

await checkTest("one clear no wins over every other answer, in both orders", async (world) => {
  const { db, services, addPhoto, check } = world;
  const score = (sexual: number) => Promise.resolve({ sexual, violence: 0, self_harm: 0 });
  const says = {
    fine: () => score(0),
    no: () => score(1),
    unsure: () => score(0.5),
    fails: () => Promise.reject(new Error("no answer")),
    silent: () => new Promise<never>(() => undefined),
  };
  const kinds = Object.keys(says) as (keyof typeof says)[];
  const pairs = [];
  for (const first of kinds)
    for (const second of kinds)
      pairs.push({ said: [first, second], photos: [await addPhoto(), await addPhoto()] });
  assert.equal(pairs.length, 25);
  // All at once, so the silent ones share one wait.
  await Promise.all(
    pairs.map(async ({ said, photos }) => {
      const scorePhoto = (sent: Uint8Array) => {
        const kind = said[photos.findIndex(({ content }) => content.at(-1) === sent.at(-1))];
        return says[kind ?? "silent"]();
      };
      const answer = await check(
        [],
        photos.map(({ id }) => id),
        { moderation: { ...services.moderation, scorePhoto }, waitMs: 3_000 },
      );
      const isRefused = said.includes("no") || said.includes("unsure");
      const isFine = said.every((kind) => kind === "fine");
      const expected = isRefused ? "photo_not_allowed" : isFine ? "fine" : "not_checked_yet";
      assert.equal(codeOf(answer), expected, said.join(" and "));
      for (const [index, { id }] of photos.entries()) {
        const saved = await db.contentCheck.findUnique({ where: { fileId: id } });
        assert.equal(saved?.answer, said[index] === "fine" ? "fine" : undefined, said.join());
      }
    }),
  );
});

/** Every answer a photo's row can hold, with each way an admin or the rules can mark it. */
function everySavedAnswer(adminId: string) {
  const at = new Date("2027-01-04T18:00:00Z");
  const answered = { rulesVersion, answeredAt: at };
  const reason = "photo_not_allowed" as const;
  const answers = {
    fine: { answer: "fine" as const, ...answered },
    no: { answer: "no" as const, reason, ...answered },
    not_sure: { answer: "not_sure" as const, reason, ...answered },
    pending: {},
  };
  return Object.entries(answers).flatMap(([name, answer]) =>
    [false, true].flatMap((isHeld) =>
      [false, true].flatMap((urgent) =>
        [null, true, false].map((letUp) => ({
          name: [name, isHeld && "held", urgent && "urgent", `let up: ${String(letUp)}`]
            .filter(Boolean)
            .join(", "),
          isLocked: isHeld || urgent,
          letUp,
          answer: name,
          row: {
            place: "post" as const,
            urgent,
            ...answer,
            ...(isHeld && { heldAt: at, heldById: adminId }),
            ...(letUp !== null && { letUp, lookedAt: at, lookedById: adminId }),
          },
        })),
      ),
    ),
  );
}

await checkTest("the check, the saved answer and using a photo always agree", async (world) => {
  const { db, poster, worker, moderation, addPhoto, check, take } = world;
  const cases = everySavedAnswer(worker.id);
  assert.equal(cases.length, 48);
  for (const { name, isLocked, letUp, answer, row } of cases) {
    for (const service of ["fine", "no"]) {
      const photo = await addPhoto();
      await db.contentCheck.create({ data: { accountId: poster.id, fileId: photo.id, ...row } });
      moderation.asked.length = 0;
      moderation.photo = service === "no" ? { sexual: 1 } : {};
      const isOpen = !isLocked && letUp === null && answer === "pending";
      const isGood = isOpen ? service === "fine" : !isLocked && (letUp ?? answer === "fine");
      const about = `${name}, and the service says ${service}`;
      const code = codeOf(await check([title], [photo.id]));
      assert.equal(code, isGood ? "fine" : "photo_not_allowed", about);
      assert.equal(await take(photo.id, "must_have_passed"), isGood, about);
      // Only a photo that still waits for an answer is ever sent.
      assert.equal(moderation.asked.includes(photo.content), isOpen, about);
      const saved = await db.contentCheck.findUniqueOrThrow({ where: { fileId: photo.id } });
      const unchanged = answer === "pending" ? null : answer;
      assert.equal(saved.answer, isOpen && isGood ? "fine" : unchanged, about);
    }
  }
});

await checkTest("an answer saved while the service looks is the one that counts", async (world) => {
  const { db, poster, worker, services, addPhoto, check, take } = world;
  for (const { name, isLocked, letUp, answer, row } of everySavedAnswer(worker.id)) {
    for (const sexual of [0, 1]) {
      const photo = await addPhoto();
      const scorePhoto = async () => {
        await db.contentCheck.create({ data: { accountId: poster.id, fileId: photo.id, ...row } });
        return { sexual, violence: 0, self_harm: 0 };
      };
      const moderation = { ...services.moderation, scorePhoto };
      const isOpen = !isLocked && letUp === null && answer === "pending";
      const isGood = isOpen ? sexual === 0 : !isLocked && (letUp ?? answer === "fine");
      const about = `${name}, and this one says ${String(sexual)}`;
      const code = codeOf(await check([], [photo.id], { moderation }));
      assert.equal(code, isGood ? "fine" : "photo_not_allowed", about);
      assert.equal(await take(photo.id, "must_have_passed"), isGood, about);
    }
  }
});

await checkTest("a photo that is held while it is being read is never sent", async (world) => {
  const { db, poster, worker, services, moderation, addPhoto, check } = world;
  const photo = await addPhoto();
  const store = {
    ...services.files,
    read: async (key: string) => {
      const heldAt = new Date();
      const held = { place: "post" as const, heldAt, heldById: worker.id };
      await db.contentCheck.create({ data: { accountId: poster.id, fileId: photo.id, ...held } });
      return services.files.read(key);
    },
  };
  assert.equal(codeOf(await check([], [photo.id], { store })), "photo_not_allowed");
  assert.deepEqual(moderation.asked, []);
});

// Every wait inside a check: the service reading the words, the store, and the service looking at the
// photo. In each, the person takes their yes back, or the time runs out, or both.
for (const step of ["words", "read", "photo"] as const) {
  for (const { isLate, isTakenBack } of [
    { isLate: false, isTakenBack: true },
    { isLate: true, isTakenBack: false },
    { isLate: true, isTakenBack: true },
  ]) {
    const what = [isTakenBack && "a yes taken back", isLate && "the time running out"]
      .filter(Boolean)
      .join(" and ");
    await checkTest(`${what} during the ${step} step stops all that follows`, async (world) => {
      const { db, services, moderation, addPhoto, agree, check, take } = world;
      const photo = await addPhoto();
      moderation.leavesOurServer = true;
      await agree(agreementVersion);
      const gate = makeGate();
      const real = services.moderation;
      const slow =
        <Sent, Answer>(name: typeof step, work: (sent: Sent) => Promise<Answer>) =>
        async (sent: Sent) => {
          const answer = await work(sent);
          if (name === step) await gate.pass();
          return answer;
        };
      const checking = check([title], [photo.id], {
        store: { ...services.files, read: slow("read", (key: string) => services.files.read(key)) },
        moderation: {
          leavesOurServer: true,
          scoreWords: slow("words", (text: string) => real.scoreWords(text)),
          scorePhoto: slow("photo", (sent: Uint8Array) => real.scorePhoto(sent)),
        },
        waitMs: isLate ? 500 : 20_000,
      });
      await gate.reached;
      const asked = [...moderation.asked];
      if (isTakenBack) await agree(null);
      if (isLate) assert.equal(codeOf(await checking), "not_checked_yet");
      gate.open();
      // What was under way still counts when it is in time. Nothing new is sent.
      const isInTime = !isLate && step === "photo";
      if (!isLate) assert.equal(codeOf(await checking), isInTime ? "fine" : "check_not_agreed");
      // Long enough for work that was left running to go wrong.
      await wait(200);
      assert.deepEqual(moderation.asked, asked);
      assert.equal(await db.contentCheck.count(), isInTime ? 1 : 0);
      assert.equal(await take(photo.id, "must_have_passed"), isInTime);
    });
  }
}

await checkTest("of two answers at the same moment, a no counts", async (world) => {
  const { db, poster, moderation, check } = world;
  moderation.leavesOurServer = true;
  let minute = 0;
  const now = agreementVersion;
  for (const [versions, expected] of [
    [[now, null], "check_not_agreed"],
    [[null, now], "check_not_agreed"],
    [[now, now, null], "check_not_agreed"],
    [[null, null], "check_not_agreed"],
    [[now + 1, null], "check_not_agreed"],
    [[now, now], "fine"],
    // Yes to both, so also to the words of today.
    [[now + 1, now], "fine"],
  ] as const) {
    // Newer than the ones before, whose answers must not matter.
    const answeredAt = new Date(Date.UTC(2027, 0, 4, 19, (minute += 1)));
    for (const version of versions) {
      await db.checkAgreement.create({ data: { accountId: poster.id, version, answeredAt } });
    }
    assert.equal(codeOf(await check([title])), expected, JSON.stringify(versions));
  }
});

/** One call the check makes: to the database, the store or the service. Times count up by one. */
interface Call {
  readonly name: string;
  readonly args: string;
  readonly began: number;
  ended: number;
}

/** Calls inside one save share its connection, so nothing else can reach the database then. */
type Visit = (call: Call, when: "before" | "after", isInsideSave: boolean) => Promise<void>;

/** Notes every call to these, whatever the check is built from, and stops before and after each. */
function makeWatcher(visit: Visit) {
  const calls: Call[] = [];
  const running = new Set<Promise<unknown>>();
  let time = 0;
  const tick = () => (time += 1);
  const watch = <Target extends object>(target: Target, isInsideSave = false): Target =>
    new Proxy(target, {
      get: (_, name) => {
        const value: unknown = Reflect.get(target, name, target);
        if (typeof value === "object" && value !== null) return watch(value, isInsideSave);
        if (typeof value !== "function") return value;
        return (...args: unknown[]) => {
          const run = async () => {
            const call: Call = {
              name: String(name),
              args: JSON.stringify(args),
              began: tick(),
              ended: Infinity,
            };
            calls.push(call);
            await visit(call, "before", isInsideSave);
            const [work, ...rest] = args;
            const sent =
              typeof work === "function"
                ? [(tx: object) => (work as (tx: object) => unknown)(watch(tx, true)), ...rest]
                : args;
            const answer: unknown = await Reflect.apply(value, target, sent);
            call.ended = tick();
            await visit(call, "after", isInsideSave);
            return answer;
          };
          const promise = run();
          running.add(promise);
          void promise.catch(() => undefined).finally(() => running.delete(promise));
          return promise;
        };
      },
    });
  return {
    calls,
    tick,
    watch,
    /** Resolves once nothing is left running, also work the check no longer waits for. */
    settle: async () => {
      do {
        await Promise.allSettled(running);
        await wait(0);
      } while (running.size > 0);
    },
  };
}

const sends = ["scoreWords", "scorePhoto"];
const saves = ["createMany", "updateMany", "$transaction"];

// The whole check, stopped before and after every call it makes, with one thing changed there. The
// calls are counted, so a call that is added later is tried too.
for (const { which, rows } of [
  { which: "one new photo", rows: [false] },
  { which: "one that waits for its answer", rows: [true] },
  { which: "one of each", rows: [false, true] },
]) {
  await checkTest(
    `a change at any moment counts from then on, ${which}`,
    async (world) => {
      const isPair = rows.length > 1;
      const { db, poster, worker, services, moderation, addPhoto, agree, check, take } = world;
      moderation.leavesOurServer = true;
      const at = new Date("2027-01-04T18:00:00Z");
      const marks = {
        held: { heldAt: at, heldById: worker.id },
        urgent: { urgent: true },
        "refused by an admin": { letUp: false, lookedAt: at, lookedById: worker.id },
      };
      const from = { accountId: poster.id, place: "post" as const };
      const waitMs = 98_765;
      const realTimeout = globalThis.setTimeout;

      /** Runs one check, and changes one thing at the stop with this number. */
      const tryOne = async (stop: number, change: string) => {
        await agree(agreementVersion);
        const old = await addPhoto();
        const fresh = [];
        for (const hasRow of rows) fresh.push({ ...(await addPhoto()), hasRow });
        const answered = { answer: "fine" as const, rulesVersion, answeredAt: at };
        await db.contentCheck.create({ data: { ...from, fileId: old.id, ...answered } });
        for (const { id, hasRow } of fresh) {
          if (hasRow) await db.contentCheck.create({ data: { ...from, fileId: id } });
        }
        const photos = [old, ...fresh];
        const [kind = "", index = "0"] = change.split(" on photo ");
        const marked = photos[Number(index)] ?? old;
        const mark = Object.entries(marks).find(([name]) => name === kind)?.[1];

        let runOut: () => void = () => undefined;
        globalThis.setTimeout = ((work: () => void, ms?: number, ...rest: unknown[]) => {
          if (ms !== waitMs) return realTimeout(work, ms, ...rest);
          runOut = work;
          return undefined;
        }) as typeof setTimeout;
        let stops = 0;
        let changedAt = Infinity;
        let about = "";
        const watcher = makeWatcher(async (call, when, isInsideSave) => {
          stops += 1;
          if (stops !== stop) return;
          about = `${change}, ${when} ${call.name}, stop ${String(stop)}`;
          if (isInsideSave && change !== "late") return;
          // Long enough for a question asked at the same time to get its answer first.
          await wait(10);
          if (change === "late") runOut();
          else if (mark) {
            await db.contentCheck.upsert({
              where: { fileId: marked.id },
              create: { ...from, fileId: marked.id, ...mark },
              update: mark,
            });
          } else await agree(null);
          changedAt = watcher.tick();
        });
        try {
          const code = codeOf(
            await check(
              [title],
              photos.map(({ id }) => id),
              {
                db: watcher.watch(db),
                store: watcher.watch(services.files),
                moderation: { leavesOurServer: true, ...watchScorers(watcher, services) },
                waitMs,
              },
            ),
          );
          await watcher.settle();
          return { code, calls: watcher.calls, changedAt, stops, about, photos, marked };
        } finally {
          globalThis.setTimeout = realTimeout;
        }
      };

      const { stops: most, code: unchanged } = await tryOne(0, "nothing");
      assert.equal(unchanged, "fine");
      assert.ok(most >= 16, `only ${String(most)} stops`);
      const changes = ["taken back", "late"];
      for (const kind of Object.keys(marks)) {
        for (const index of [0, ...rows.map((_, each) => each + 1)]) {
          changes.push(`${kind} on photo ${String(index)}`);
        }
      }
      for (const change of changes) {
        for (let stop = 1; stop <= most; stop += 1) {
          const { code, calls, changedAt, about, photos, marked } = await tryOne(stop, change);
          if (changedAt === Infinity) continue;
          const isLate = change === "late";
          const isMark = change.includes("photo");
          // One question at a time, so a change made before its answer is in must be seen. With two
          // photos another question may be under way, so then it must have started later.
          const sees = (call: Call) => (isPair ? call.began : call.ended) > changedAt;
          const asked = calls.filter(({ name }) => !sends.includes(name) && !saves.includes(name));
          for (const send of calls.filter(({ name }) => sends.includes(name))) {
            const photo = photos.find(({ content }) => send.args === JSON.stringify([content]));
            const others = photos.filter((each) => each !== photo);
            const isAbout = ({ args }: Call) =>
              (photo && args.includes(photo.id)) || !others.some(({ id }) => args.includes(id));
            const isSeen = asked.some(
              (each) =>
                each.name !== "read" && isAbout(each) && sees(each) && each.ended < send.began,
            );
            const isStopped = isLate
              ? send.began > changedAt
              : isSeen && (!isMark || photo === marked);
            assert.ok(!isStopped, `${about}: sent ${photo ? "a photo" : "the words"}`);
          }
          // Saying fine is a promise that takeFile keeps, up to the last look.
          if (isMark && asked.some(sees)) assert.equal(code, "photo_not_allowed", about);
          if (isLate && calls.some(({ began }) => began > changedAt)) {
            assert.equal(code, "not_checked_yet", about);
          }
          for (const photo of photos) {
            const isUsable = await take(photo.id, "must_have_passed");
            if (isMark && photo === marked) assert.equal(isUsable, false, about);
            else if (code === "fine") assert.equal(isUsable, true, about);
            if (isLate && photo !== photos[0]) {
              const inTime = calls.some(
                ({ name, ended }) => saves.includes(name) && ended < changedAt,
              );
              assert.ok(!isUsable || inTime, `${about}: saved too late`);
            }
          }
        }
      }
    },
    // A few hundred checks.
    180_000,
  );
}

function watchScorers(
  { watch }: Pick<ReturnType<typeof makeWatcher>, "watch">,
  { moderation }: Pick<World["services"], "moderation">,
) {
  return watch({
    scoreWords: (text: string) => moderation.scoreWords(text),
    scorePhoto: (photo: Uint8Array) => moderation.scorePhoto(photo),
  });
}
