// Sends real saved things to a stand-in server, and checks that each arrives once, in order, and
// only as the person who made it.
import { Directory } from "expo-file-system";

import { type Database, openDatabase } from "../store/database";
import { newFolder } from "../store/fake-sqlite";
import { steps } from "../store/tables";
import { createFakeServer, type FakeServer, refusal } from "./fake-server";
import { openOutbox, type Outbox } from "./outbox";
import { countUnsent } from "./things";

jest.mock("expo-sqlite", () => jest.requireActual<object>("../store/fake-sqlite"));
jest.mock("expo-file-system", () => jest.requireActual<object>("../store/fake-files"));
jest.mock("expo-crypto", () => {
  const { randomUUID } = jest.requireActual<{ randomUUID: () => string }>("node:crypto");
  return { randomUUID };
});

const pat = "0b4a2f0e-7d0f-4d5e-9d0c-3f6f5f0a1b2c";
const fence = "11111111-1111-4111-8111-111111111111";
const lawn = "22222222-2222-4222-8222-222222222222";
const roof = "33333333-3333-4333-8333-333333333333";
const shed = "44444444-4444-4444-8444-444444444444";
const SECOND = 1000;
const HOUR = 3600 * SECOND;

let database: Database;
let server: FakeServer;
let outbox: Outbox;
const refresh = jest.fn<Promise<void>, [readonly string[], string | null]>();
const onSignInEnded = jest.fn();
const onUpdateNeeded = jest.fn();

const open = () =>
  openOutbox({
    store: {
      accountId: pat,
      folder: new Directory(newFolder()),
      read: database.read,
      write: database.write,
    },
    signIn: { accountId: pat, token: "pat-token" },
    serverUrl: server.address,
    refresh,
    onSignInEnded,
    onUpdateNeeded,
  });

beforeEach(async () => {
  jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] });
  refresh.mockReset().mockResolvedValue();
  onSignInEnded.mockReset();
  onUpdateNeeded.mockReset();
  server = createFakeServer();
  jest.spyOn(globalThis, "fetch").mockImplementation(server.fetch as typeof fetch);
  database = await openDatabase(newFolder(), "ab".repeat(32), steps);
  outbox = await open();
});

afterEach(async () => {
  outbox.close();
  await database.close();
  jest.restoreAllMocks();
  jest.useRealTimers();
});

/** Lets everything that can happen now happen. */
async function settle() {
  for (let turn = 0; turn < 400; turn += 1)
    await new Promise<void>((resolve) => setImmediate(resolve));
}

async function pass(ms: number) {
  await jest.advanceTimersByTimeAsync(ms);
  await settle();
}

/**
 * Like `pass`, but the phone sleeps: the clock jumps, and tries happen only in the last 5 minutes.
 * The jump moves only the clock. A timer that was due during it goes off that much later.
 */
async function sleep(ms: number) {
  const awake = Math.min(ms, 300 * SECOND);
  jest.setSystemTime(Date.now() + ms - awake);
  await pass(awake);
}

async function save(questId: string, name = "your save") {
  const result = await outbox.enqueue(
    "saveQuest",
    { questId },
    { questId, words: { name }, refreshes: [] },
  );
  if (!result.ok) throw new Error(result.why);
  return result.id;
}

async function eta(questId: string, minutes: number) {
  const result = await outbox.enqueue(
    "sendEta",
    { questId, minutes },
    { questId, words: { name: "your ETA" }, refreshes: [] },
  );
  if (!result.ok) throw new Error(result.why);
  return result.id;
}

async function apply(limitHours = 24) {
  const words = { name: "your application", waiting: "Waiting to send. Not applied yet." };
  const about = { questId: fence, words, refreshes: [], limitHours };
  const result = await outbox.enqueue("applyToQuest", { questId: fence, note: "Hi" }, about);
  if (!result.ok) throw new Error(result.why);
  return result.id;
}

const states = () => outbox.list().map(({ state }) => state.at);
const minutesRan = () => server.ran.map(({ input }) => input.minutes);

/** The app is closed and opened again. What was in memory is gone. */
async function restart() {
  outbox.close();
  outbox = await open();
  await settle();
}

test("a thing made with no signal is still there after a restart, and goes once", async () => {
  server.hasSignal = false;
  await eta(fence, 10);
  await settle();
  expect(states()).toEqual(["waiting"]);
  await restart();
  expect(states()).toEqual(["waiting"]);
  server.hasSignal = true;
  await pass(5 * SECOND);
  expect(minutesRan()).toEqual([10]);
  expect(outbox.list()).toEqual([]);
  await pass(HOUR);
  expect(server.asked).toHaveLength(1);
});

test("things for one quest go in order, and other quests don't wait for them", async () => {
  server.holds = true;
  const first = await eta(fence, 1);
  await eta(fence, 2);
  await save(lawn);
  await save(roof);
  await save(shed);
  await settle();
  expect(server.asked.map(({ input }) => input.questId)).toEqual([fence, lawn, roof]);
  expect(outbox.list()[1]?.state).toEqual({
    at: "held",
    first: { id: first, name: "your ETA", isRefused: false },
  });
  server.letGo();
  await settle();
  expect(server.ran).toHaveLength(5);
  expect(minutesRan().filter(Boolean)).toEqual([1, 2]);
});

test("a lost answer is asked for again with the same id, and it runs once", async () => {
  server.losesAnswers = true;
  await eta(fence, 10);
  await settle();
  expect(states()).toEqual(["unsure"]);
  server.losesAnswers = false;
  await pass(5 * SECOND);
  expect(outbox.list()).toEqual([]);
  expect(server.ran).toHaveLength(1);
  expect(server.asked).toHaveLength(2);
  expect(server.asked[1]).toEqual(server.asked[0]);
});

test("the app dies while sending: it opens as unsure, and nothing runs twice", async () => {
  server.holds = true;
  await eta(fence, 10);
  await settle();
  expect(states()).toEqual(["sending"]);
  outbox.close();
  server.hasSignal = false;
  outbox = await open();
  expect(states()).toEqual(["unsure"]);
  server.letGo();
  await settle();
  server.hasSignal = true;
  await pass(5 * SECOND);
  expect(server.ran).toHaveLength(1);
  expect(server.asked[1]?.requestId).toBe(server.asked[0]?.requestId);
  expect(outbox.list()).toEqual([]);
});

test("with no signal it tries less and less often, and at once when something changes", async () => {
  server.hasSignal = false;
  const tries = jest.spyOn(globalThis, "fetch");
  await eta(fence, 10);
  await save(lawn);
  await settle();
  tries.mockClear();
  outbox.tryNow();
  await settle();
  expect(tries).toHaveBeenCalledTimes(1);
  for (const seconds of [5, 15, 30, 60, 120, 300, 300]) {
    tries.mockClear();
    await pass(seconds * SECOND - 1);
    expect(tries).not.toHaveBeenCalled();
    await pass(1);
    expect(tries).toHaveBeenCalledTimes(1);
  }
  server.hasSignal = true;
  outbox.tryNow();
  await settle();
  expect(server.ran).toHaveLength(2);
});

test("a thousand tries with no signal change nothing, and it still goes once", async () => {
  server.hasSignal = false;
  const tries = jest.spyOn(globalThis, "fetch");
  await eta(fence, 10);
  await pass(1000 * 300 * SECOND);
  expect(tries.mock.calls.length).toBeGreaterThan(1000);
  expect(states()).toEqual(["waiting"]);
  server.hasSignal = true;
  await pass(300 * SECOND);
  expect(minutesRan()).toEqual([10]);
  expect(outbox.list()).toEqual([]);
});

test("a hotel's sign-in page is not our server", async () => {
  const page = () => Promise.resolve(new Response("<html>Welcome</html>"));
  jest.spyOn(globalThis, "fetch").mockImplementation(page);
  await eta(fence, 10);
  await settle();
  expect(states()).toEqual(["waiting"]);
});

test("a refusal holds back only its own quest, and fixing it keeps its place", async () => {
  server.says(refusal("not_hired", "You're not hired."));
  server.holds = true;
  const first = await eta(fence, 1);
  await settle();
  await eta(fence, 2);
  await save(lawn);
  server.letGo();
  await settle();
  expect(outbox.list().map(({ state }) => state)).toEqual([
    { at: "refused", reason: "You're not hired." },
    { at: "held", first: { id: first, name: "your ETA", isRefused: true } },
  ]);
  expect(await outbox.change(first, "sendEta", { questId: fence, minutes: 3 })).toBe("saved");
  await settle();
  expect(minutesRan().filter(Boolean)).toEqual([3, 2]);
  expect(new Set(server.asked.map(({ requestId }) => requestId)).size).toBe(4);
});

test("Try again on a refused one sends the same thing with a new id", async () => {
  server.says(refusal("not_hired"));
  const id = await eta(fence, 1);
  await settle();
  expect(await outbox.retry(id)).toBe("saved");
  await settle();
  expect(minutesRan()).toEqual([1]);
  expect(server.asked[1]?.requestId).not.toBe(server.asked[0]?.requestId);
});

test("a waiting thing can be changed or removed, and what was removed never runs", async () => {
  server.hasSignal = false;
  const first = await eta(fence, 1);
  const second = await eta(fence, 2);
  await settle();
  expect(await outbox.change(first, "sendEta", { questId: fence, minutes: 9 })).toBe("saved");
  expect(await outbox.remove(second)).toBe("removed");
  server.hasSignal = true;
  outbox.tryNow();
  await settle();
  expect(minutesRan()).toEqual([9]);
});

test("one that is on its way can't be changed", async () => {
  server.holds = true;
  const id = await eta(fence, 1);
  await settle();
  expect(await outbox.change(id, "sendEta", { questId: fence, minutes: 9 })).toBe("too late");
  server.letGo();
  await settle();
  expect(minutesRan()).toEqual([1]);
});

test("an unsure one is removed only once the server says it won't run", async () => {
  server.says(refusal("still_running"));
  const id = await eta(fence, 1);
  await settle();
  expect(states()).toEqual(["unsure"]);
  server.hasSignal = false;
  await pass(30 * SECOND);
  expect(await outbox.remove(id)).toBe("no signal");
  expect(states()).toEqual(["unsure"]);
  server.hasSignal = true;
  expect(await outbox.remove(id)).toBe("removed");
  await pass(HOUR);
  expect(server.ran).toEqual([]);
  expect(outbox.list()).toEqual([]);
});

test("removing one that already went through says so, and the screens load it", async () => {
  server.losesAnswers = true;
  const about = { questId: fence, words: { name: "your save" }, refreshes: ["loadQuest"] as const };
  const saved = await outbox.enqueue("saveQuest", { questId: fence }, about);
  await settle();
  server.losesAnswers = false;
  expect(await outbox.remove(saved.ok ? saved.id : 0)).toBe("too late");
  await settle();
  expect(refresh).toHaveBeenCalledWith(["loadQuest"], fence);
  expect(server.ran).toHaveLength(1);
});

test("one that waited past its limit asks first, and goes only when the person says so", async () => {
  server.hasSignal = false;
  const id = await apply();
  await pass(25 * HOUR);
  server.hasSignal = true;
  await pass(HOUR);
  expect(states()).toEqual(["asking"]);
  expect(server.asked).toEqual([]);
  expect(await outbox.retry(id)).toBe("saved");
  await settle();
  expect(server.ran).toHaveLength(1);
});

test("an unsure one past its limit is taken back, then asks with a new id", async () => {
  server.says(refusal("still_running"));
  const id = await apply();
  await settle();
  server.hasSignal = false;
  await pass(25 * HOUR);
  expect(states()).toEqual(["unsure"]);
  server.hasSignal = true;
  outbox.tryNow();
  await settle();
  expect(states()).toEqual(["asking"]);
  expect(server.asked.map(({ name }) => name)).toEqual(["applyToQuest", "takeBack"]);
  await outbox.retry(id);
  await settle();
  expect(server.ran).toHaveLength(1);
  expect(server.asked[2]?.requestId).not.toBe(server.asked[0]?.requestId);
});

test("an unsure one past its limit that did go through is shown as done", async () => {
  server.losesAnswers = true;
  await apply();
  await settle();
  server.hasSignal = false;
  await pass(25 * HOUR);
  Object.assign(server, { hasSignal: true, losesAnswers: false });
  outbox.tryNow();
  await settle();
  expect(outbox.list()).toEqual([]);
  expect(server.ran).toHaveLength(1);
});

test("anything asks first after 30 days, whatever its limit", async () => {
  server.hasSignal = false;
  await eta(lawn, 1);
  await apply(9999);
  await save(fence);
  await settle();
  await sleep(29 * 24 * HOUR);
  expect(states()).toEqual(["waiting", "waiting", "held"]);
  await sleep(2 * 24 * HOUR);
  expect(states().slice(0, 2)).toEqual(["asking", "asking"]);
});

test("after five slips by the server the person is told, and it keeps trying the same id", async () => {
  server.says(...Array.from({ length: 5 }, () => refusal("server_error")));
  await eta(fence, 1);
  await pass(5 * SECOND);
  await pass(15 * SECOND);
  await pass(30 * SECOND);
  expect(states()).toEqual(["unsure"]);
  await pass(60 * SECOND);
  expect(states()).toEqual(["failed"]);
  await pass(120 * SECOND);
  expect(outbox.list()).toEqual([]);
  expect(new Set(server.asked.map(({ requestId }) => requestId)).size).toBe(1);
});

test("too many tries slows everything down, and the thing never left as far as anyone knows", async () => {
  server.says(refusal("too_many_tries"));
  await eta(fence, 1);
  await settle();
  expect(states()).toEqual(["waiting"]);
  await save(lawn);
  outbox.tryNow();
  await pass(59 * SECOND);
  expect(server.asked).toHaveLength(1);
  await pass(SECOND);
  expect(server.ran).toHaveLength(2);
});

test.each([
  ["not_signed_in", onSignInEnded],
  ["update_needed", onUpdateNeeded],
])("%s stops everything, and loses nothing", async (code, told) => {
  server.says(refusal(code));
  await eta(fence, 1);
  await settle();
  await save(lawn);
  outbox.tryNow();
  await pass(HOUR);
  expect(told).toHaveBeenCalledTimes(1);
  expect(server.asked).toHaveLength(1);
  expect(await countUnsent(database)).toBe(2);
  await restart();
  expect(server.ran).toHaveLength(2);
  expect(server.asked[1]?.requestId).toBe(server.asked[0]?.requestId);
});

test("everything goes as the person who made it, and a sign-in for someone else is refused", async () => {
  await eta(fence, 1);
  await settle();
  expect(server.asked[0]?.token).toBe("Bearer pat-token");
  await expect(
    openOutbox({
      store: {
        accountId: pat,
        folder: new Directory(newFolder()),
        read: database.read,
        write: database.write,
      },
      signIn: { accountId: "sam", token: "sam-token" },
      serverUrl: server.address,
      refresh,
      onSignInEnded,
      onUpdateNeeded,
    }),
  ).rejects.toThrow("same person");
});

test("an answer that comes after the person changed is dropped, and nothing more goes", async () => {
  server.holds = true;
  await eta(fence, 1);
  await eta(fence, 2);
  await settle();
  outbox.close();
  server.letGo();
  await pass(HOUR);
  expect(server.asked).toHaveLength(1);
  expect(await countUnsent(database)).toBe(2);
});

test("a sent thing stays on screen until the screens have loaded it", async () => {
  refresh.mockRejectedValueOnce(new Error("No signal"));
  await outbox.enqueue(
    "saveQuest",
    { questId: fence },
    { questId: fence, words: { name: "your save" }, refreshes: ["loadQuest"] },
  );
  await settle();
  expect(states()).toEqual(["sent"]);
  expect(await countUnsent(database)).toBe(0);
  await pass(5 * SECOND);
  expect(outbox.list()).toEqual([]);
  expect(server.asked).toHaveLength(1);
});

test("a full phone never shows a thing as saved", async () => {
  outbox.close();
  const write = () => Promise.reject(new Error("Error code 13: database or disk is full"));
  database = { ...database, write };
  outbox = await open();
  const about = { questId: fence, words: { name: "your save" }, refreshes: [] };
  expect(await outbox.enqueue("saveQuest", { questId: fence }, about)).toEqual({
    ok: false,
    why: "full",
  });
  expect(outbox.list()).toEqual([]);
  expect(server.asked).toEqual([]);
});

test("the list changes only when something did", async () => {
  server.hasSignal = false;
  const onChange = jest.fn();
  const stop = outbox.subscribe(onChange);
  await save(fence);
  expect(onChange).toHaveBeenCalled();
  expect(outbox.list()).toBe(outbox.list());
  stop();
  onChange.mockClear();
  await save(lawn);
  expect(onChange).not.toHaveBeenCalled();
});
