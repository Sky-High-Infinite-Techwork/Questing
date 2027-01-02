// Sends real saved things with photos to a stand-in server and store, and checks that each photo
// gets there once, before what it belongs to, whatever happens to the signal on the way.
import { Directory } from "expo-file-system";

import { createFakeServer, type FakeServer, refusal } from "../outbox/fake-server";
import { openOutbox, type Outbox } from "../outbox/outbox";
import { type Database, openDatabase } from "../store/database";
import { newFolder } from "../store/fake-sqlite";
import { steps } from "../store/tables";
import { addPhoto, type FileStore, findFile } from "./phone-files";

jest.mock("expo-sqlite", () => jest.requireActual<object>("../store/fake-sqlite"));
jest.mock("expo-file-system", () => jest.requireActual<object>("../store/fake-files"));
jest.mock("expo-crypto", () => {
  const { randomUUID } = jest.requireActual<{ randomUUID: () => string }>("node:crypto");
  return { randomUUID };
});

const pat = "0b4a2f0e-7d0f-4d5e-9d0c-3f6f5f0a1b2c";
const fence = "11111111-1111-4111-8111-111111111111";
const takenAt = "2027-01-04T19:00:00Z";
const SECOND = 1000;
const HOUR = 3600 * SECOND;

let database: Database;
let store: FileStore & { accountId: string };
let server: FakeServer;
let outbox: Outbox;

const open = () =>
  openOutbox({
    store,
    signIn: { accountId: pat, token: "pat-token" },
    serverUrl: server.address,
    refresh: () => Promise.resolve(),
    onSignInEnded: jest.fn(),
    onUpdateNeeded: jest.fn(),
  });

beforeEach(async () => {
  jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] });
  server = createFakeServer();
  jest.spyOn(globalThis, "fetch").mockImplementation(server.fetch as typeof fetch);
  const folder = newFolder();
  database = await openDatabase(folder, "ab".repeat(32), steps);
  const { read, write } = database;
  store = { accountId: pat, folder: new Directory(`file://${folder}`), read, write };
  outbox = await open();
});

afterEach(async () => {
  outbox.close();
  await database.close();
  jest.restoreAllMocks();
  jest.useRealTimers();
});

async function settle() {
  for (let turn = 0; turn < 400; turn += 1)
    await new Promise<void>((resolve) => setImmediate(resolve));
}

async function pass(ms: number) {
  await jest.advanceTimersByTimeAsync(ms);
  await settle();
}

const picture = new Uint8Array([1, 2, 3]);

async function photo(content = picture) {
  const added = await addPhoto(store, content);
  if (!added.ok) throw new Error(added.why);
  return added.id;
}

const proof = (fileId: string) => ({ kind: "after_photo", fileId, takenAt }) as const;

async function saveProof(fileId: string) {
  const input = { questId: fence, proof: proof(fileId) };
  const words = { name: "your photo" };
  const saved = await outbox.enqueue("addProof", input, { questId: fence, words, refreshes: [] });
  if (!saved.ok) throw new Error(saved.why);
  await settle();
  return saved.id;
}

async function saveEta(minutes: number) {
  const about = { questId: fence, words: { name: "your ETA" }, refreshes: [] };
  await outbox.enqueue("sendEta", { questId: fence, minutes }, about);
  await settle();
}

const states = () => outbox.list().map(({ state }) => state.at);
const proofsRan = () =>
  server.ran
    .filter(({ name }) => name === "addProof")
    .map(({ input }) => (input.proof as { fileId: string }).fileId);
const rooms = () => server.asked.filter(({ name }) => name === "startUpload");

test("a photo gets there first, and then what it belongs to names it as the server does", async () => {
  const id = await photo();
  await saveProof(id);
  expect(rooms()[0]?.input).toEqual({
    questId: fence,
    file: { contentType: "image/jpeg", sizeBytes: 3 },
  });
  expect([...server.files.values()].map((file) => [...file])).toEqual([[1, 2, 3]]);
  expect(proofsRan()).toEqual([...server.files.keys()]);
  expect(outbox.list()).toEqual([]);
  expect(await findFile(store, id)).toMatchObject({ isWaiting: false, fileId: proofsRan()[0] });
});

test("with no signal a photo waits, also after a restart, and goes in its turn", async () => {
  server.hasSignal = false;
  await saveEta(5);
  await saveProof(await photo());
  await saveEta(1);
  outbox.close();
  outbox = await open();
  await settle();
  expect(states()).toEqual(["waiting", "held", "held"]);
  server.hasSignal = true;
  await pass(5 * SECOND);
  expect(server.ran.map(({ name }) => name)).toEqual(["sendEta", "addProof", "sendEta"]);
  expect(server.files.size).toBe(1);
});

test("a photo whose answer got lost goes to the same place again, so the store has it once", async () => {
  server.storeSays = [0, 500];
  await saveProof(await photo());
  expect(states()).toEqual(["waiting"]);
  await pass(5 * SECOND);
  await pass(15 * SECOND);
  expect(server.filesSent).toHaveLength(3);
  expect(rooms()).toHaveLength(1);
  expect(server.files.size).toBe(1);
  expect(proofsRan()).toHaveLength(1);
});

test("a photo that stands still is stopped, and tried again", async () => {
  server.filesStandStill = true;
  await saveProof(await photo());
  expect(states()).toEqual(["waiting"]);
  server.filesStandStill = false;
  await pass(59 * SECOND);
  expect(server.filesSent).toHaveLength(1);
  await pass(SECOND);
  await pass(5 * SECOND);
  expect(proofsRan()).toHaveLength(1);
});

test("a link that ended gets one new one, and then the person is told", async () => {
  server.storeSays = [403];
  await saveProof(await photo());
  expect(rooms()).toHaveLength(2);
  expect(proofsRan()).toHaveLength(1);

  server.storeSays = [403, 403];
  const id = await photo();
  const thing = await saveProof(id);
  expect(states()).toEqual(["refused"]);
  expect(await findFile(store, id)).not.toBeNull();
  await outbox.retry(thing);
  await settle();
  expect(proofsRan()).toHaveLength(2);
});

test("a store that is closed for a while is tried again, and after five times the person is told", async () => {
  server.says(...Array.from({ length: 5 }, () => refusal("provider_unavailable")));
  await saveProof(await photo());
  expect(states()).toEqual(["waiting"]);
  for (const seconds of [5, 15, 30, 60]) await pass(seconds * SECOND);
  expect(states()).toEqual(["failed"]);
  await pass(120 * SECOND);
  expect(proofsRan()).toHaveLength(1);
});

test("a photo the server has lost goes once more, and then the person is told", async () => {
  await saveEta(1);
  let timesLost = 2;
  const { fetch } = server;
  jest.spyOn(globalThis, "fetch").mockImplementation((async (url: string, options: object) => {
    if (url.endsWith("addProof") && timesLost > 0) {
      timesLost -= 1;
      server.says(refusal("file_missing", "Send it again."));
    }
    return fetch(url, options);
  }) as typeof globalThis.fetch);
  const thing = await saveProof(await photo());
  expect(states()).toEqual(["refused"]);
  const tries = server.asked.filter(({ name }) => name === "addProof");
  expect(new Set(tries.map(({ requestId }) => requestId)).size).toBe(2);
  expect(server.filesSent).toHaveLength(2);
  timesLost = 1; // The person asked, so it may go twice again.
  await outbox.retry(thing);
  await settle();
  expect(proofsRan()).toHaveLength(1);
});

test("once the server says a photo is missing, nothing is unsure any more", async () => {
  server.stops.set("addProof", "still_running");
  await saveProof(await photo());
  await pass(HOUR);
  expect(outbox.list()).toMatchObject([{ mayHaveRun: true }]);
  server.stops.set("addProof", "file_missing");
  server.filesStandStill = true; // So it stays here while its photo goes again.
  outbox.tryNow();
  await settle();
  expect(server.filesSent).toHaveLength(2);
  expect(outbox.list()).toMatchObject([{ mayHaveRun: false }]);
  expect(proofsRan()).toEqual([]);
});

test("one that passes its limit while its photo is on its way asks first", async () => {
  let arrive = () => {};
  const { fetch } = server;
  jest.spyOn(globalThis, "fetch").mockImplementation((async (url: string, options: RequestInit) => {
    if (options.method === "PUT") await new Promise<void>((resolve) => (arrive = resolve));
    return fetch(url, options as Parameters<typeof fetch>[1]);
  }) as typeof globalThis.fetch);
  const input = { questId: fence, proof: proof(await photo()) };
  const about = { questId: fence, words: { name: "your photo" }, refreshes: [] };
  await outbox.enqueue("addProof", input, { ...about, limitHours: 0.01 });
  await pass(40 * SECOND);
  arrive();
  await settle();
  expect(states()).toEqual(["asking"]);
  expect(proofsRan()).toEqual([]);
});

test("removing it stops the photo on its way, and takes it from the phone", async () => {
  server.filesStandStill = true;
  const id = await photo();
  const thing = await saveProof(id);
  expect(await outbox.remove(thing)).toBe("removed");
  await pass(HOUR);
  expect(await findFile(store, id)).toBeNull();
  expect(proofsRan()).toEqual([]);
});

test("a photo that is swapped for another on its way never gets used", async () => {
  server.filesStandStill = true;
  const [first, second] = [await photo(), await photo(new Uint8Array([4, 5]))];
  const thing = await saveProof(first);
  server.filesStandStill = false;
  const input = { questId: fence, proof: proof(second) };
  expect(await outbox.change(thing, "addProof", input)).toBe("saved");
  await pass(5 * SECOND);
  expect(proofsRan().map((id) => [...(server.files.get(id) ?? [])])).toEqual([[4, 5]]);
  expect(await findFile(store, first)).toBeNull();
});

test("nothing more goes once the person signs out while a photo is on its way", async () => {
  server.filesStandStill = true;
  const id = await photo();
  await saveProof(id);
  outbox.close();
  server.filesStandStill = false;
  await pass(HOUR);
  expect(server.filesSent).toHaveLength(1);
  expect(await findFile(store, id)).toMatchObject({ isWaiting: true, fileId: null });
});

test("a photo that is gone from the phone is said to be gone", async () => {
  server.hasSignal = false;
  const id = await photo();
  await saveProof(id);
  new Directory(store.folder, "files").delete();
  server.hasSignal = true;
  await pass(5 * SECOND);
  expect(outbox.list()[0]?.state).toMatchObject({
    at: "refused",
    reason: expect.stringContaining("isn’t on this phone") as string,
  });
});
