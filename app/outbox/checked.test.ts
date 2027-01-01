// What the check on words and photos stops, what may go past it, and that changing, removing or
// outwaiting a stopped thing never sends anything twice.
import { Directory } from "expo-file-system";

import type { ActionInput } from "@questing/shared/action";

import type { ContractOf } from "../actions/contracts";
import { type Database, openDatabase } from "../store/database";
import { newFolder } from "../store/fake-sqlite";
import { steps } from "../store/tables";
import { createFakeServer, type FakeServer } from "./fake-server";
import { type QueuedAction, waitsForStopped } from "./kinds";
import { openOutbox, type Outbox } from "./outbox";
import { canSendMore } from "./send-all";
import type { AboutAction } from "./things";

jest.mock("expo-sqlite", () => jest.requireActual<object>("../store/fake-sqlite"));
jest.mock("expo-file-system", () => jest.requireActual<object>("../store/fake-files"));
jest.mock("expo-crypto", () => {
  const { randomUUID } = jest.requireActual<{ randomUUID: () => string }>("node:crypto");
  return { randomUUID };
});

const pat = "0b4a2f0e-7d0f-4d5e-9d0c-3f6f5f0a1b2c";
const fence = "11111111-1111-4111-8111-111111111111";
const lawn = "22222222-2222-4222-8222-222222222222";
const chat = "33333333-3333-4333-8333-333333333333";
const otherChat = "44444444-4444-4444-8444-444444444444";
const SECOND = 1000;
const HOUR = 3600 * SECOND;

let database: Database;
let server: FakeServer;
let outbox: Outbox;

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
    refresh: () => Promise.resolve(),
    onSignInEnded: jest.fn(),
    onUpdateNeeded: jest.fn(),
  });

beforeEach(async () => {
  jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] });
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

async function restart() {
  outbox.close();
  outbox = await open();
  await settle();
}

/** Nothing here reads the input but the order rule, so it holds only what that looks at. */
async function add(
  action: QueuedAction,
  questId: string | null = fence,
  input: object = {},
  limitHours = 24 * 30,
) {
  const about = {
    questId,
    words: { name: `your ${action}`, waiting: "Waiting to send." },
    refreshes: [],
    limitHours,
  };
  const result = await outbox.enqueue(
    action,
    { ...(questId && { questId }), ...input } as unknown as ActionInput<ContractOf<QueuedAction>>,
    about as AboutAction<QueuedAction>,
  );
  if (!result.ok) throw new Error(result.why);
  await settle();
  return result.id;
}

const message = (text: string, chatId = chat, limitHours?: number) =>
  add("sendMessage", fence, { messageId: chat, chatId, text }, limitHours);
const change = (id: number, text: string) =>
  outbox.change(id, "sendMessage", { messageId: chat, chatId: chat, text });
const ran = () => server.ran.map(({ name }) => name);
const texts = () => server.ran.map(({ input }) => input.text);
const states = () => outbox.list().map(({ state }) => state.at);
const requestsOf = (name: string) =>
  new Set(server.asked.filter((asked) => asked.name === name).map(({ requestId }) => requestId));

test.each(["not_checked_yet", "check_not_agreed", "words_not_allowed"])(
  "a message with the answer %s holds no Mark done, pay, report or evidence",
  async (code) => {
    server.stops.set("sendMessage", code);
    await message("Hi");
    await add("markDone");
    await add("confirmAndPay");
    await add("reportProblem");
    await add("addEvidence");
    expect(ran()).toEqual(["markDone", "confirmAndPay", "reportProblem", "addEvidence"]);
  },
);

const stoppable: QueuedAction[] = [
  "sendMessage",
  "addProof",
  "addMaterials",
  "sendFixPhoto",
  "postQuest",
  "updateProfile",
  "reportProblem",
  "addEvidence",
  "ratePerson",
  "tipWorker",
  "markDone",
];

test.each<[QueuedAction[], QueuedAction[]]>([
  [["reportProblem", "postQuest", "addProof", "addMaterials", "sendFixPhoto"], []],
  [["addEvidence"], ["reportProblem"]],
  [["markDone"], ["addProof", "addMaterials"]],
  [["startQuest", "changeClock", "markOnMyWay", "sendEta", "confirmAndPay"], ["markDone"]],
  [["tipWorker", "ratePerson", "cancelQuest", "hire"], ["markDone"]],
  [["sendMessage"], ["sendMessage"]],
  [["updateProfile"], ["updateProfile"]],
])("behind something the check stopped, %j wait only for %j", (actions, expected) => {
  const input = { questId: fence, chatId: chat };
  for (const action of actions) {
    const waitsFor = stoppable.filter((earlier) =>
      waitsForStopped(
        { action, input, stage: "new" },
        { action: earlier, input, stage: "unchecked" },
      ),
    );
    expect({ action, waitsFor: waitsFor.toSorted() }).toEqual({
      action,
      waitsFor: expected.toSorted(),
    });
  }
});

test("a refusal for any other reason still holds its line", async () => {
  server.stops.set("sendMessage", "chat_closed");
  await message("Hi");
  await add("markDone");
  await add("reportProblem");
  expect(ran()).toEqual([]);
  expect(states()).toEqual(["refused", "held", "held"]);
});

test("Mark done waits for a proof photo, and keeps the time it was tapped", async () => {
  server.stops.set("addProof", "not_checked_yet");
  const proof = await add("addProof");
  const tapped = Date.now();
  const sentAt = jest.spyOn(globalThis, "fetch");
  await add("markDone");
  await add("confirmAndPay");
  await add("reportProblem");
  await add("addProof", fence, { proof: "another" });
  expect(ran()).toEqual(["reportProblem"]);
  expect(outbox.list().map(({ state }) => state)).toMatchObject([
    { at: "unchecked" },
    { at: "held", first: { id: proof, unchecked: "unchecked" } },
    { at: "held", first: { id: proof, unchecked: "unchecked" } },
    { at: "unchecked" },
  ]);
  await pass(HOUR);
  server.stops.clear();
  await pass(HOUR);
  expect(ran()).toEqual(["reportProblem", "addProof", "addProof", "markDone", "confirmAndPay"]);
  const done = sentAt.mock.calls.find(([url]) => url === `${server.address}/actions/markDone`);
  expect(JSON.stringify(done?.[1]?.headers)).toContain(new Date(tapped).toISOString());
  expect(outbox.list()).toEqual([]);
});

test("a stopped materials photo, once removed, lets Mark done go at once", async () => {
  server.stops.set("addMaterials", "not_checked_yet");
  const materials = await add("addMaterials");
  await add("markDone");
  expect(states()).toEqual(["unchecked", "held"]);
  expect(await outbox.remove(materials)).toBe("removed");
  await settle();
  expect(ran()).toEqual(["markDone"]);
});

test("a chat stays in order behind a waiting message, and goes past a refused one", async () => {
  server.stops.set("first", "not_checked_yet");
  await message("first");
  await message("second");
  await message("elsewhere", otherChat);
  expect(texts()).toEqual(["elsewhere"]);
  server.stops.clear();
  await pass(HOUR);
  expect(texts()).toEqual(["elsewhere", "first", "second"]);

  server.stops.set("bad", "words_not_allowed");
  await message("bad");
  await message("third");
  expect(texts()).toEqual(["elsewhere", "first", "second", "third"]);
  expect(states()).toEqual(["refused"]);
});

test("with one post waiting, another post, a profile change and a report go", async () => {
  server.stops.set("one", "not_checked_yet");
  await add("postQuest", null, { postKey: "one" });
  await add("postQuest", null, { postKey: "two" });
  await add("updateProfile", null);
  await add("reportProblem", null);
  expect(ran()).toEqual(["postQuest", "updateProfile", "reportProblem"]);
});

test.each(["not_checked_yet", "name_not_allowed"])(
  "a profile change with the answer %s holds only the next profile change",
  async (code) => {
    server.stops.set("updateProfile", code);
    await add("updateProfile", null);
    await add("updateProfile", null);
    await add("reportProblem", null);
    await add("setFavorite", null, { personId: pat, favorite: true });
    expect(ran()).toEqual(["reportProblem", "setFavorite"]);
    expect(states()).toHaveLength(2);
    expect(states()[1]).toBe("held");
  },
);

test("two things about the same tool stay in order, and another tool goes past", async () => {
  server.stops.set("addTool", "not_checked_yet");
  await add("addTool", null, { name: "Saw" });
  await add("removeTool", null, { name: "Saw" });
  await add("removeTool", null, { name: "Drill" });
  expect(server.ran.map(({ input }) => input.name)).toEqual(["Drill"]);
});

test("a wait slows nothing else, and goes by itself with the same request", async () => {
  server.stops.set("sendMessage", "not_checked_yet");
  await message("Hi");
  await pass(HOUR);
  expect(states()).toEqual(["unchecked"]); // Never "failed", however often it was tried.
  expect(canSendMore(outbox)).toBe(true);
  await add("markDone", lawn);
  expect(ran()).toEqual(["markDone"]);
  server.stops.clear();
  await pass(HOUR);
  expect(ran()).toEqual(["markDone", "sendMessage"]);
  expect(requestsOf("sendMessage").size).toBe(1);
});

test("it looks the same during each new try, and can be changed then", async () => {
  server.stops.set("sendMessage", "not_checked_yet");
  const id = await message("Hi");
  server.holds = true;
  outbox.tryNow();
  await settle();
  expect(server.asked).toHaveLength(2);
  expect(states()).toEqual(["unchecked"]);
  await add("markDone", lawn);
  expect(states()).toEqual(["unchecked", "sending"]);
  const changed = change(id, "Hello");
  await settle();
  server.stops.clear();
  server.letGo();
  expect(await changed).toBe("too late"); // That try went through after all.
  await settle();
  expect(server.ran.filter(({ name }) => name === "sendMessage")).toHaveLength(1);
  expect(outbox.list()).toEqual([]);
});

/** A message that waits for the check, after an earlier try that got no answer. */
async function unanswered(hasRun: boolean, limitHours?: number) {
  if (!hasRun) server.stops.set("sendMessage", "still_running");
  server.losesAnswers = true;
  const id = await message("Hi", chat, limitHours);
  server.losesAnswers = false;
  server.stops.set("sendMessage", "not_checked_yet");
  outbox.tryNow();
  await settle();
  expect(states()).toEqual(["unchecked"]);
  return id;
}

test.each([
  { hasRun: false, answer: "saved", sent: ["Hello"] },
  { hasRun: true, answer: "too late", sent: ["Hi"] },
])("changing a waiting one says $answer, and one goes", async ({ hasRun, answer, sent }) => {
  const id = await unanswered(hasRun);
  const before = requestsOf("sendMessage");
  server.stops.clear();
  expect(await change(id, "Hello")).toBe(answer);
  await pass(HOUR);
  expect(texts()).toEqual(sent);
  expect(requestsOf("sendMessage").size).toBe(hasRun ? before.size : before.size + 1);
  expect(outbox.list()).toEqual([]);
});

test.each([
  { hasRun: false, answer: "removed", sent: [] },
  { hasRun: true, answer: "too late", sent: ["Hi"] },
])("removing a waiting one says $answer", async ({ hasRun, answer, sent }) => {
  const id = await unanswered(hasRun);
  server.stops.clear();
  expect(await outbox.remove(id)).toBe(answer);
  await pass(HOUR);
  expect(texts()).toEqual(sent);
  expect(outbox.list()).toEqual([]);
});

test("with no signal a waiting one can't be changed or removed, and keeps its words", async () => {
  const id = await unanswered(false);
  server.hasSignal = false;
  expect(await change(id, "Hello")).toBe("no signal");
  expect(await outbox.remove(id)).toBe("no signal");
  expect(outbox.list()).toMatchObject([{ input: { text: "Hi" }, state: { at: "unchecked" } }]);
  server.hasSignal = true;
  server.stops.clear();
  await pass(HOUR);
  expect(texts()).toEqual(["Hi"]);
});

test("a waiting one is still waiting after a restart, and goes once", async () => {
  await unanswered(false);
  await restart();
  expect(states()).toEqual(["unchecked"]);
  server.stops.clear();
  await pass(HOUR);
  expect(texts()).toEqual(["Hi"]);
  expect(requestsOf("sendMessage").size).toBe(1);
});

test.each([
  { hasRun: false, code: "not_checked_yet" },
  { hasRun: false, code: "check_not_agreed" },
  { hasRun: true, code: "not_checked_yet" },
])("past its limit it asks first, or is done ($code, $hasRun)", async ({ hasRun, code }) => {
  const id = await unanswered(hasRun, 2);
  server.stops.set("sendMessage", code);
  outbox.tryNow();
  await settle();
  await pass(3 * HOUR);
  expect(states()).toEqual(hasRun ? [] : ["asking"]);
  server.stops.clear();
  await pass(HOUR);
  expect(texts()).toEqual(hasRun ? ["Hi"] : []);
  if (hasRun) return;
  await add("markDone"); // It still holds nothing that may go past.
  expect(ran()).toEqual(["markDone"]);
  expect(await outbox.retry(id)).toBe("saved");
  await settle();
  expect(texts()).toEqual([undefined, "Hi"]);
});

test("one that needs the person's yes goes only after it, and nothing keeps asking", async () => {
  server.stops.set("sendMessage", "check_not_agreed");
  await message("Hi");
  await message("there");
  await pass(HOUR);
  expect(states()).toEqual(["needs yes", "held"]);
  expect(server.asked).toHaveLength(1);
  expect(canSendMore(outbox)).toBe(false);
  await restart();
  expect(states()).toEqual(["needs yes", "held"]);
  expect(server.asked).toHaveLength(1);
  server.stops.clear();
  await outbox.saidYes();
  await settle();
  expect(texts()).toEqual(["Hi", "there"]);
  expect(requestsOf("sendMessage").size).toBe(2);
});

test("a yes that comes while one is on its way still counts", async () => {
  server.stops.set("sendMessage", "check_not_agreed");
  server.holds = true;
  await message("Hi");
  const yes = outbox.saidYes();
  server.letGo();
  await yes;
  server.stops.clear();
  await pass(HOUR);
  expect(texts()).toEqual(["Hi"]);
});

test("one that needs a yes can be tried by itself", async () => {
  server.stops.set("sendMessage", "check_not_agreed");
  const id = await message("Hi");
  server.stops.clear();
  expect(await outbox.retry(id)).toBe("saved");
  await settle();
  expect(texts()).toEqual(["Hi"]);
});
