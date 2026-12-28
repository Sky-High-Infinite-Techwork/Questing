// Signs people out with things still waiting, with and without a signal.
import { Directory } from "expo-file-system";

import { endLater, keepEndKey, readKeysToEnd } from "../store/end-keys";
import { leftBehindWords, sendingFirstWords } from "../ui/words";
import { sendBeforeSignOut } from "./before-sign-out";
import { createEnding } from "./end-sign-ins";
import { createFakeServer, type FakeServer, refusal } from "./fake-server";
import { openOutbox, type Outbox } from "./outbox";
import { type Database, openDatabase } from "../store/database";
import { secureStore } from "../store/fake-secure-store";
import { newFolder } from "../store/fake-sqlite";
import { steps } from "../store/tables";

jest.mock("expo-sqlite", () => jest.requireActual<object>("../store/fake-sqlite"));
jest.mock("expo-secure-store", () => jest.requireActual<object>("../store/fake-secure-store"));
jest.mock("expo-file-system", () => jest.requireActual<object>("../store/fake-files"));
jest.mock("expo-crypto", () => {
  const { randomUUID } = jest.requireActual<{ randomUUID: () => string }>("node:crypto");
  return { randomUUID };
});

const fence = "11111111-1111-4111-8111-111111111111";
const lawn = "22222222-2222-4222-8222-222222222222";
let database: Database;
let server: FakeServer;
let outbox: Outbox;

beforeEach(async () => {
  secureStore.items.clear();
  jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] });
  server = createFakeServer();
  jest.spyOn(globalThis, "fetch").mockImplementation(server.fetch as typeof fetch);
  database = await openDatabase(newFolder(), "ab".repeat(32), steps);
  outbox = await openOutbox({
    store: {
      accountId: "pat",
      folder: new Directory(newFolder()),
      read: database.read,
      write: database.write,
    },
    signIn: { accountId: "pat", token: "pat-token" },
    serverUrl: server.address,
    refresh: () => Promise.resolve(),
    onSignInEnded: jest.fn(),
    onUpdateNeeded: jest.fn(),
  });
});

afterEach(async () => {
  outbox.close();
  await database.close();
  jest.restoreAllMocks();
  jest.useRealTimers();
});

async function settle() {
  for (let turn = 0; turn < 400; turn += 1) {
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}

async function pass(seconds: number) {
  await jest.advanceTimersByTimeAsync(seconds * 1000);
  await settle();
}

const save = (questId: string) =>
  outbox.enqueue(
    "saveQuest",
    { questId },
    { questId, words: { name: "your save" }, refreshes: [] },
  );

test("with a signal, everything goes before they sign out", async () => {
  server.hasSignal = false;
  await save(fence);
  await save(fence);
  await save(lawn);
  await settle();
  server.hasSignal = true;
  expect(await sendBeforeSignOut(outbox)).toEqual({ unsent: 0, unsure: 0 });
  expect(server.ran).toHaveLength(3);
});

test("with no signal it doesn't keep them waiting, and says what is left", async () => {
  server.hasSignal = false;
  await save(fence);
  await save(lawn);
  await settle();
  expect(await sendBeforeSignOut(outbox)).toEqual({ unsent: 2, unsure: 0 });
  expect(outbox.list()).toHaveLength(2);
});

test("one that got no answer is counted as one that may have gone through", async () => {
  server.losesAnswers = true;
  await save(fence);
  await save(fence);
  expect(await sendBeforeSignOut(outbox)).toEqual({ unsent: 1, unsure: 1 });
});

test("it doesn't wait for what only the person can fix", async () => {
  server.says(refusal("not_found"));
  await save(fence);
  await settle();
  await save(fence);
  expect(await sendBeforeSignOut(outbox)).toEqual({ unsent: 2, unsure: 0 });
});

test("it waits 30 seconds at most", async () => {
  server.holds = true;
  await save(fence);
  await settle();
  const onLeft = jest.fn();
  void sendBeforeSignOut(outbox).then(onLeft);
  await pass(29);
  expect(onLeft).not.toHaveBeenCalled();
  await pass(1);
  expect(onLeft).toHaveBeenCalledWith({ unsent: 0, unsure: 1 });
});

test("the words count one thing and many", () => {
  expect(sendingFirstWords(2)).toBe("Sending 2 things first…");
  expect(leftBehindWords({ unsent: 2, unsure: 1 })).toBe(
    "2 things haven’t sent. If you sign out now, they’ll be deleted. 1 thing may have gone through already.",
  );
  expect(leftBehindWords({ unsent: 1, unsure: 0 })).toBe(
    "1 thing hasn’t sent. If you sign out now, it’ll be deleted.",
  );
});

test("two sign-outs with no signal both end later, and each key goes until it is answered", async () => {
  await keepEndKey("pat's key");
  await endLater();
  await keepEndKey("sam's key");
  await endLater();
  await keepEndKey("the key in use");
  let hasSignal = false;
  const asked: string[] = [];
  const ending = createEnding((key) => {
    asked.push(key);
    return Promise.resolve(hasSignal);
  });
  ending.tryNow();
  await settle();
  expect(asked).toEqual(["pat's key"]);
  hasSignal = true;
  await pass(5);
  expect(asked).toEqual(["pat's key", "pat's key", "sam's key"]);
  expect(await readKeysToEnd()).toEqual([]);
  await pass(600);
  expect(asked).toHaveLength(3);
});

test("a sign-out while another is being ended is not missed", async () => {
  await keepEndKey("pat's key");
  await endLater();
  const ended: string[] = [];
  const ending = createEnding(async (key) => {
    if (ended.length === 0) {
      await keepEndKey("sam's key");
      await endLater();
      ending.tryNow();
    }
    ended.push(key);
    return true;
  });
  ending.tryNow();
  await settle();
  expect(ended).toEqual(["pat's key", "sam's key"]);
});
