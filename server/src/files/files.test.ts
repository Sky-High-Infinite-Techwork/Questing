// Sends, checks, uses, opens and deletes files, and checks that no one gets another person's.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test, type TestContext } from "node:test";

import { photoType } from "@questing/shared/actions/files";
import { addProof } from "@questing/shared/actions/live";
import { withoutHiddenDetails } from "@questing/shared/photo";

import { withTestDatabase } from "../../../tests/database.ts";
import { photoWithLocation } from "../../../tests/photo-with-location.ts";
import { fakeServices } from "../../../tests/services.ts";
import { sendTap } from "../actions/repeat/send-tap.ts";
import { runJobs } from "../jobs/run-jobs.ts";
import { answerFileLink, standInFiles } from "../services/files/stand-in.ts";
import {
  checkArrived,
  fileActions,
  fileJobs,
  fileMissing,
  type OpenRule,
  takeFile,
} from "./files.ts";

const hour = 60 * 60_000;
const day = 24 * hour;
const cleanPhoto = withoutHiddenDetails(photoWithLocation()) ?? new Uint8Array();

type Fixture = Parameters<Parameters<typeof withTestDatabase>[0]>[0];
type World = Awaited<ReturnType<typeof makeWorld>>;

function fileTest(name: string, run: (world: World) => Promise<void>) {
  return test(name, { timeout: 60_000 }, (t) =>
    withTestDatabase(async (fixture) => run(await makeWorld(fixture, t))),
  );
}

async function makeWorld({ db, poster, worker, paid }: Fixture, t: TestContext) {
  const errors = t.mock.method(console, "error", () => undefined);
  const stranger = await db.account.create({ data: {} });
  const { services, offline, stored } = fakeServices();
  let now = new Date("2027-01-04T19:00:00Z");
  const setup = { db, store: services.files, clock: () => now };
  const openRules: OpenRule[] = [];
  const send = (as: string, name: string, input: object, store = setup.store) =>
    sendTap(
      {
        db,
        clock: setup.clock,
        actions: fileActions({ ...setup, store, openRules }),
        findPerson: (accountId) => Promise.resolve({ accountId, sessionId: "one" }),
      },
      { name, input, id: null, at: null, as },
    );
  const photo = { contentType: "image/jpeg", sizeBytes: cleanPhoto.length };
  /** Asks for a link, and gives back the file's row. */
  const start = async (as: string, questId: string | null = null, sizeBytes = photo.sizeBytes) => {
    const { data } = await send(as, "startUpload", { questId, file: { ...photo, sizeBytes } });
    return db.storedFile.findUniqueOrThrow({ where: { id: (data as { fileId: string }).fileId } });
  };
  const check = ({ id, ownerId }: { id: string; ownerId: string }) =>
    checkArrived(setup, { fileId: id, ownerId });
  return {
    db,
    poster,
    worker,
    stranger,
    paid,
    photo,
    offline,
    stored,
    openRules,
    errors,
    setup,
    send,
    start,
    check,
    /** A photo that got here and passed its check. */
    arrive: async (as: string, questId: string | null = null) => {
      const file = await start(as, questId);
      stored.set(file.storageKey, cleanPhoto);
      assert.equal(await check(file), true);
      return file;
    },
    take: (file: { id: string; ownerId: string }, change: object = {}) =>
      db.$transaction((tx) =>
        takeFile(tx, {
          id: file.id,
          ownerId: file.ownerId,
          questId: null,
          contentTypes: photoType.options,
          check: "not_checked",
          now,
          ...change,
        }),
      ),
    pass: (ms: number) => {
      now = new Date(now.getTime() + ms);
    },
    runJobs: () => runJobs({ db, kinds: fileJobs(setup), clock: setup.clock }),
  };
}

await fileTest("the owner gets an hour to send, and an hour to open", async (world) => {
  const { poster, photo, stored, check, send } = world;
  const sent = await send(poster.id, "startUpload", { questId: null, file: photo });
  const { fileId, ...link } = sent.data as Record<string, unknown>;
  const file = await world.db.storedFile.findUniqueOrThrow({ where: { id: String(fileId) } });
  assert.deepEqual(link, {
    uploadUrl: `https://files.example/send/${file.storageKey}`,
    uploadHeaders: { "Content-Type": "image/jpeg" },
    expiresAt: "2027-01-04T20:00:00.000Z",
  });
  assert.equal(file.ownerId, poster.id);

  // Not before it arrived and was checked, not even for the owner.
  assert.equal((await send(poster.id, "openFile", { fileId })).code, "not_found");
  assert.equal(await check(file), false);
  stored.set(file.storageKey, cleanPhoto);
  assert.equal((await send(poster.id, "openFile", { fileId })).code, "not_found");
  assert.equal(await check(file), true);
  assert.deepEqual((await send(poster.id, "openFile", { fileId })).data, {
    contentType: "image/jpeg",
    openUrl: `https://files.example/open/${file.storageKey}`,
    expiresAt: "2027-01-04T20:00:00.000Z",
  });
});

await fileTest("only the people on a quest can add a file to it", async (world) => {
  const { db, poster, worker, stranger, paid, photo, send } = world;
  const add = async (as: string, questId = paid.id) =>
    (await send(as, "startUpload", { questId, file: photo })).code;
  assert.equal(await add(poster.id), undefined);
  assert.equal(await add(worker.id), "not_found");
  await db.quest.update({ where: { id: paid.id }, data: { hiredWorkerId: worker.id } });
  assert.equal(await add(worker.id), undefined);
  assert.equal(await add(stranger.id), "not_found");
  assert.equal(await add(poster.id, randomUUID()), "not_found");
  assert.equal(await db.storedFile.count(), 2);
});

await fileTest("a video or a file that is too big is refused", async ({ db, send, poster }) => {
  for (const file of [
    { contentType: "video/mp4", sizeBytes: 100 },
    { contentType: "image/jpeg", sizeBytes: 25 * 1024 * 1024 + 1 },
    { contentType: "image/png", sizeBytes: 100 },
  ]) {
    assert.equal((await send(poster.id, "startUpload", { questId: null, file })).code, "bad_input");
  }
  assert.equal(await db.storedFile.count(), 0);
});

await fileTest("a file that isn't what the phone said is deleted", async (world) => {
  const { db, poster, stored, start, check, runJobs, send } = world;
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const wrong = [
    { name: "hidden details", content: photoWithLocation(), sizeBytes: photoWithLocation().length },
    { name: "another kind", content: png, sizeBytes: png.length },
    { name: "another size", content: cleanPhoto, sizeBytes: cleanPhoto.length + 1 },
  ];
  for (const { name, content, sizeBytes } of wrong) {
    const file = await start(poster.id, null, sizeBytes);
    stored.set(file.storageKey, content);
    assert.equal(await check(file), false, name);
    assert.equal(await db.storedFile.count(), 0, name);
    assert.equal((await send(poster.id, "openFile", { fileId: file.id })).code, "not_found");
    await runJobs();
    assert.equal(stored.size, 0, name);
  }
});

await fileTest("another person's file can't be checked, used or opened", async (world) => {
  const { db, stranger, poster, stored, start, check, arrive, take, send } = world;
  const waiting = await start(poster.id);
  stored.set(waiting.storageKey, photoWithLocation());
  assert.equal(await check({ id: waiting.id, ownerId: stranger.id }), false);
  assert.equal(await db.storedFile.count(), 1, "a stranger's check deleted it");

  const file = await arrive(poster.id);
  assert.equal(await check({ id: file.id, ownerId: stranger.id }), false);
  assert.equal(await take(file, { ownerId: stranger.id }), false);
  const opened = await send(stranger.id, "openFile", { fileId: file.id });
  const missing = await send(stranger.id, "openFile", { fileId: randomUUID() });
  assert.deepEqual(opened, missing);
});

await fileTest("a section's rule lets others open its files, and only those", async (world) => {
  const { poster, worker, stranger, paid, arrive, openRules, send } = world;
  const file = await arrive(poster.id, paid.id);
  const other = await arrive(poster.id);
  const open = async (as: string, fileId: string) =>
    (await send(as, "openFile", { fileId })).code ?? "opened";
  assert.equal(await open(worker.id, file.id), "not_found");
  openRules.push(
    () => Promise.resolve(false),
    ({ questId }, accountId) => Promise.resolve(questId === paid.id && accountId === worker.id),
  );
  assert.equal(await open(worker.id, file.id), "opened");
  assert.equal(await open(worker.id, other.id), "not_found");
  assert.equal(await open(stranger.id, file.id), "not_found");
  assert.equal(await open(poster.id, other.id), "opened");
});

await fileTest(
  "a held photo has no link for anyone, and an urgent one only its owner",
  async (world) => {
    const { db, poster, worker, stranger, arrive, openRules, send } = world;
    openRules.push((_, accountId) => Promise.resolve(accountId === worker.id));
    const at = new Date();
    const answered = { rulesVersion: 1, answeredAt: at };
    const reason = "photo_not_allowed" as const;
    for (const answer of [
      { answer: "fine" as const, ...answered },
      { answer: "no" as const, reason, ...answered },
      { answer: "not_sure" as const, reason, ...answered },
      {},
    ]) {
      for (const { isHeld, urgent } of [
        { isHeld: false, urgent: false },
        { isHeld: false, urgent: true },
        { isHeld: true, urgent: false },
        { isHeld: true, urgent: true },
      ]) {
        const { id } = await arrive(poster.id);
        const held = isHeld ? { heldAt: at, heldById: stranger.id } : {};
        await db.contentCheck.create({
          data: { accountId: poster.id, place: "post", fileId: id, urgent, ...answer, ...held },
        });
        const opens = async (as: string) =>
          (await send(as, "openFile", { fileId: id })).code ?? "yes";
        const about = JSON.stringify({ ...answer, isHeld, urgent });
        assert.equal(await opens(poster.id), isHeld ? "not_found" : "yes", about);
        assert.equal(await opens(worker.id), isHeld || urgent ? "not_found" : "yes", about);
        assert.equal(await opens(stranger.id), "not_found", about);
      }
    }
  },
);

await fileTest("a hold also shuts the links people already have", async (world) => {
  const { db, poster, worker, stranger, arrive, openRules, send, setup } = world;
  const { clock } = setup;
  const store = standInFiles({ db, clock, publicUrl: "http://localhost:4310" });
  openRules.push((_, accountId) => Promise.resolve(accountId === worker.id));
  const visit = async (link: string, from = db) => {
    const { pathname } = new URL(link);
    const key = pathname.replace("/files/", "");
    return (await answerFileLink(new Request(link), key, { db: from, clock })).status;
  };
  const at = new Date();
  for (const { isHeld, urgent } of [
    { isHeld: false, urgent: false },
    { isHeld: false, urgent: true },
    { isHeld: true, urgent: false },
    { isHeld: true, urgent: true },
  ]) {
    for (const hasRow of [false, true]) {
      for (const [as, isStopped] of [
        [poster, isHeld],
        [worker, isHeld || urgent],
      ] as const) {
        const about = JSON.stringify({ isHeld, urgent, hasRow, isOwner: as === poster });
        const { id, storageKey, contentType } = await arrive(poster.id);
        await store.linkToSend(storageKey, contentType, at);
        await db.standInFile.update({
          where: { key: storageKey },
          data: { content: Uint8Array.from(cleanPhoto) },
        });
        const from = { accountId: poster.id, place: "post" as const, fileId: id };
        if (hasRow) await db.contentCheck.create({ data: from });
        const opened = await send(as.id, "openFile", { fileId: id }, store);
        const link = (opened.data as { openUrl: string }).openUrl;
        assert.equal(await visit(link), 200, about);

        const mark = { urgent, ...(isHeld && { heldAt: at, heldById: stranger.id }) };
        const change = () =>
          db.contentCheck.upsert({
            where: { fileId: id },
            create: { ...from, ...mark },
            update: mark,
          });
        // While the file is being read, and then for every visit after it.
        const midway = db.$extends({
          query: {
            standInFile: {
              findUnique: async ({ args, query }) => {
                const file = await query(args);
                if (args.select?.content) await change();
                return file;
              },
            },
          },
        }) as unknown as typeof db;
        const expected = isStopped ? 403 : 200;
        assert.equal(await visit(link, midway), expected, `${about}, midway`);
        assert.equal(await visit(link), expected, about);
        const asOwner = new URL(link);
        asOwner.searchParams.set("for", as === poster ? "other" : "owner");
        assert.equal(await visit(asOwner.href), 403, "nobody can change who a link is for");
      }
    }
  }
});

await fileTest("a file is used only where it fits, and can be used again", async (world) => {
  const { db, poster, paid, stored, start, arrive, take } = world;
  const waiting = await start(poster.id);
  stored.set(waiting.storageKey, cleanPhoto);
  assert.equal(await take(waiting), false, "it was never checked");

  const file = await arrive(poster.id, paid.id);
  assert.equal(await take(file), false, "it is for another quest");
  const right = { questId: paid.id };
  assert.equal(await take(file, { ...right, contentTypes: ["video/mp4"] }), false);
  const usedAt = async () =>
    (await db.storedFile.findUniqueOrThrow({ where: { id: file.id } })).usedAt;
  assert.equal(await usedAt(), null);
  assert.equal(await take(file, right), true);
  assert.notEqual(await usedAt(), null);
  assert.equal(await take(file, right), true);
});

for (const reason of ["invalid", "unused"]) {
  await fileTest(`a slow database still queues deletion of an ${reason} photo`, async (world) => {
    const { db, start, poster, stored, check, setup, pass } = world;
    const file = await start(poster.id);
    // Longer than Prisma's default transaction, shorter than the shared statement limit.
    await db.$executeRaw`
      CREATE FUNCTION slow_delete() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        PERFORM pg_sleep(5.5);
        RETURN OLD;
      END $$`;
    await db.$executeRaw`
      CREATE TRIGGER slow_delete BEFORE DELETE ON "StoredFile"
      FOR EACH ROW EXECUTE FUNCTION slow_delete()`;

    if (reason === "invalid") {
      stored.set(file.storageKey, new Uint8Array([0]));
      assert.equal(await check(file), false);
    } else {
      pass(8 * day);
      await fileJobs(setup).delete_unused_files.run();
    }

    assert.equal(await db.storedFile.count(), 0);
    assert.equal(await db.job.count({ where: { kind: "delete_file", key: file.storageKey } }), 1);
  });
}

await fileTest("only a file nobody used in 7 days is deleted", async (world) => {
  const { db, poster, stored, start, arrive, take, pass, runJobs } = world;
  const used = await arrive(poster.id);
  await take(used);
  const unused = await arrive(poster.id);
  await start(poster.id);
  pass(7 * day - 1);
  const fresh = await arrive(poster.id);
  await runJobs();
  assert.equal(await db.storedFile.count(), 4);

  pass(hour);
  await runJobs();
  const left = await db.storedFile.findMany({ select: { id: true } });
  assert.deepEqual(left.map(({ id }) => id).sort(), [used.id, fresh.id].sort());
  assert.ok(!stored.has(unused.storageKey));
  assert.equal(stored.size, 2);
});

await fileTest("when the store is down, nothing is lost or let through", async (world) => {
  const { db, poster, photo, offline, stored, start, arrive, check, send, runJobs, pass } = world;
  const file = await arrive(poster.id);
  const waiting = await start(poster.id);
  stored.set(waiting.storageKey, photoWithLocation());
  offline.add("files");
  const input = { questId: null, file: photo };
  assert.equal((await send(poster.id, "startUpload", input)).code, "provider_unavailable");
  assert.equal(await db.storedFile.count(), 2);
  const opened = await send(poster.id, "openFile", { fileId: file.id });
  assert.equal(opened.code, "provider_unavailable");
  await assert.rejects(check(waiting), /offline/);

  // It comes back just long enough for the check, so the bad file is deleted on a later try.
  offline.clear();
  assert.equal(await check(waiting), false);
  offline.add("files");
  await runJobs();
  assert.ok(stored.has(waiting.storageKey));
  offline.clear();
  pass(hour);
  await runJobs();
  assert.ok(!stored.has(waiting.storageKey));
});

await fileTest("without a store, nobody can send and the reason isn't logged", async (world) => {
  const { db, setup, photo, poster, errors } = world;
  const actions = fileActions({ ...setup, store: undefined, openRules: [] });
  const answer = await sendTap(
    {
      db,
      actions,
      clock: setup.clock,
      findPerson: () => Promise.resolve({ accountId: poster.id, sessionId: "one" }),
    },
    {
      name: "startUpload",
      input: { questId: null, file: photo },
      id: null,
      at: null,
      as: "poster",
    },
  );
  assert.equal(answer.code, "provider_unavailable");
  assert.equal(errors.mock.callCount(), 0);
});

await test("a section can send the shared answer for a photo that is missing", () => {
  const code: string = fileMissing.code;
  assert.ok(addProof.failures.some((failure) => failure === code));
});
