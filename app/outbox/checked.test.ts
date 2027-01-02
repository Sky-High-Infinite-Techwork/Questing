// What the check on words and photos stops, what may go past it, and that changing, removing or
// outwaiting a stopped thing never sends anything twice.
import { Directory } from "expo-file-system";

import type { ActionInput } from "@questing/shared/action";

import type { ContractOf } from "../actions/contracts";
import { type Database, openDatabase } from "../store/database";
import { newFolder } from "../store/fake-sqlite";
import { steps } from "../store/tables";
import { leftBehindWords } from "../ui/words";
import { sendBeforeSignOut } from "./before-sign-out";
import { createFakeServer, type FakeServer, refusal } from "./fake-server";
import { hasItsKeys, type QueuedAction, waitsForStopped } from "./kinds";
import { openOutbox, type Outbox } from "./outbox";
import { canSendMore } from "./send-all";
import { type AboutAction, countUnsent } from "./things";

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

test.each([true, false])(
  "trying a waiting one again by hand is the same request (ran before: %s)",
  async (hasRun) => {
    const id = await unanswered(hasRun);
    const before = requestsOf("sendMessage");
    const asks = server.asked.length;
    server.stops.clear();
    expect(await outbox.retry(id)).toBe("saved");
    await settle();
    expect(server.asked).toHaveLength(asks + 1);
    expect(requestsOf("sendMessage")).toEqual(before);
    expect(texts()).toEqual(["Hi"]);
    expect(outbox.list()).toEqual([]);
  },
);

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

const visit = "55555555-5555-4555-8555-5555555555aa";
const dated = { regularId: visit, date: "2027-01-04" };
/** Every two that wait for each other only about the same thing, with what both are about. */
const keyed: [QueuedAction, QueuedAction, Record<string, string>][] = [
  ...(["addTool", "removeTool"] as const).flatMap((one) =>
    (["addTool", "removeTool"] as const).map(
      (other): [QueuedAction, QueuedAction, Record<string, string>] => [
        one,
        other,
        { name: "Saw" },
      ],
    ),
  ),
  ...(["saveQuest", "unsaveQuest"] as const).flatMap((one) =>
    (["saveQuest", "unsaveQuest"] as const).map(
      (other): [QueuedAction, QueuedAction, Record<string, string>] => [
        one,
        other,
        { questId: visit },
      ],
    ),
  ),
  ["answerVisit", "answerVisit", { visitId: visit }],
  ["blockVisitDate", "blockVisitDate", dated],
  ["sendMessage", "sendMessage", { chatId: visit }],
  ["setFavorite", "setFavorite", { personId: visit }],
  ["setShowcase", "setShowcase", { portfolioItemId: visit }],
  ["applyToQuest", "applyToQuest", { questId: visit }],
  ["decideDispute", "decideDispute", { disputeId: visit }],
  ["offerToHelp", "offerToHelp", { questId: visit }],
];

const waits = (action: QueuedAction, input: object, earlier: QueuedAction, before: object) =>
  waitsForStopped(
    { action, input, stage: "new" },
    { action: earlier, input: before, stage: "unchecked" },
  );

test.each(keyed)(
  "%s waits for %s about the same thing, however it is written",
  (one, other, about) => {
    const written = [
      about,
      Object.fromEntries(
        Object.entries(about).map(([key, value]) => [
          key,
          key === "name" ? ` ${value}\n` : value.toUpperCase(),
        ]),
      ),
    ];
    for (const now of written)
      for (const before of written) expect(waits(one, now, other, before)).toBe(true);
    for (const key of Object.keys(about)) {
      const value = key === "name" ? "saw" : key === "date" ? "2027-01-05" : chat;
      expect(waits(one, { ...about, [key]: value }, other, about)).toBe(false);
    }
  },
);

test("messages in one chat and things on one quest stay in order, however their ids are written", async () => {
  const big = visit.toUpperCase();
  server.stops.set("sendMessage", "check_not_agreed");
  await message("first", visit);
  await message("second", big);
  await add("addProof", visit, { proof: "stopped" });
  server.stops.set("stopped", "not_checked_yet");
  await add("addProof", visit, { proof: "stopped" });
  await add("markDone", big);
  expect(ran()).toEqual(["addProof"]);
  await restart();
  server.stops.clear();
  await outbox.saidYes();
  await settle();
  expect(texts().filter(Boolean)).toEqual(["first", "second"]);
  expect(ran().slice(-1)).toEqual(["markDone"]);
  expect(server.ran.find(({ input }) => input.text === "second")?.input.chatId).toBe(big);
});

const unreadable = [
  ...["null", "7", '"words"', "[]", "true", "{"],
  ...["{}", '{"chatId":null}', '{"chatId":7}', '{"chatId":{}}', '{"chatId":"that one"}'],
];

test.each(unreadable)(
  "a saved message that is %s never goes, and the others go in order",
  async (broken) => {
    const sent = ["first", "second", "third"];
    for (const text of sent) {
      server.ran.length = 0;
      server.stops.set("sendMessage", "check_not_agreed");
      const ids = [await message("first"), await message("second"), await message("third")];
      const id = ids[sent.indexOf(text)] ?? 0;
      expect(states()).toEqual(["needs yes", "held", "held"]);
      outbox.close();
      await database.write(({ run }) =>
        run("UPDATE outbox SET input = ? WHERE id = ?", broken, id),
      );
      await restart();
      expect(outbox.list().map((one) => one.id)).toEqual(ids.filter((one) => one !== id));
      const asks = server.asked.length;
      server.stops.clear();
      await outbox.saidYes();
      await settle();
      expect(texts()).toEqual(sent.filter((one) => one !== text));
      expect(server.asked).toHaveLength(asks + 2);
      await restart();
      expect(outbox.list()).toEqual([]);
      expect(await countUnsent(database)).toBe(1);
      await database.write(({ run }) => run("DELETE FROM outbox"));
      await restart();
    }
  },
);

test.each(keyed)("a %s that doesn't say what it is about counts as unreadable", (one, _, about) => {
  expect(hasItsKeys(one, about)).toBe(true);
  for (const key of Object.keys(about)) {
    for (const wrong of [undefined, null, 7, {}, ""]) {
      expect(hasItsKeys(one, { ...about, [key]: wrong })).toBe(false);
    }
  }
});

/** Each kind that says what it is about, once. */
const kindsWithKeys = [...new Map(keyed.map(([one, , about]) => [one, about]))];

/** Wrong in every key it has: not there, or in a shape the contract refuses. */
const wrongInputs = (about: Record<string, string>) => [
  ...[undefined, null, 7, [], "words"],
  ...Object.keys(about).flatMap((key) =>
    [undefined, null, 7, {}, "", "   ", "2027-2-3 or that one", "x".repeat(61)].map((value) => ({
      ...about,
      [key]: value === "2027-2-3 or that one" && key === "name" ? "\n" : value,
    })),
  ),
  ...("date" in about ? [{ ...about, date: "2027-2-3" }] : []),
];

const enqueue = (action: QueuedAction, input: unknown, words: unknown = { name: "it" }) =>
  outbox.enqueue(
    action,
    input as ActionInput<ContractOf<QueuedAction>>,
    { questId: null, words, refreshes: [], limitHours: 2 } as AboutAction<QueuedAction>,
  );
const rows = () => database.read("SELECT * FROM outbox ORDER BY id");

test.each(kindsWithKeys)(
  "a %s the phone couldn't read back is never saved, new or changed",
  async (action, about) => {
    const wrong = wrongInputs(about);
    for (const input of wrong) {
      expect({ input, answer: await enqueue(action, input) }).toEqual({
        input,
        answer: { ok: false, why: "failed" },
      });
    }
    expect(await rows()).toEqual([]);

    for (const stage of ["new", "refused", "unchecked"]) {
      server.hasSignal = stage !== "new";
      server.stops.set(action, stage === "refused" ? "bad_input" : "not_checked_yet");
      const id = await add(action, null, about);
      const before = await rows();
      const asks = server.asked.length;
      expect(before).toMatchObject([{ stage }]);
      for (const input of wrong) {
        const answer = await outbox.change(
          id,
          action,
          input as unknown as ActionInput<ContractOf<QueuedAction>>,
        );
        expect({ stage, input, answer }).toEqual({ stage, input, answer: "failed" });
      }
      expect(await rows()).toEqual(before);
      expect(server.asked).toHaveLength(asks); // The server still keeps the old one.
      await database.write(({ run }) => run("DELETE FROM outbox"));
      await restart();
    }
  },
);

test("one with words the phone couldn't read back is never saved", async () => {
  for (const words of [null, {}, { name: 7 }, { name: "it", waiting: null }])
    expect(await enqueue("markDone", { questId: fence }, words)).toMatchObject({ ok: false });
  expect(await rows()).toEqual([]);
});

/** The answers that say nothing about an earlier try, and the ones that leave this try open. */
const settled = ["not_checked_yet", "check_not_agreed", "too_many_tries"];
const leftOpen = ["no answer", "still_running", "server_error"];
const every = [...settled, ...leftOpen];

test("whatever comes back in three tries, it is unsure exactly when one try got no final answer", async () => {
  const lists = every.flatMap((one) =>
    every.flatMap((two) => every.map((three) => [one, two, three])),
  );
  for (const answers of lists) {
    server.hasSignal = true;
    server.says(refusal(answers[0] === "no answer" ? "still_running" : String(answers[0])));
    server.losesAnswers = answers[0] === "no answer";
    const id = await message("Hi");
    for (const [index, answer] of answers.entries()) {
      if (index > 0) {
        server.says(refusal(answer === "no answer" ? "still_running" : answer));
        server.losesAnswers = answer === "no answer";
        server.hasSignal = true;
        if (states()[0] === "needs yes") await outbox.retry(id);
        else outbox.tryNow();
        await settle();
      }
      server.hasSignal = false;
      const unsure = answers.slice(0, index + 1).some((one) => leftOpen.includes(one));
      const expected = { answers, index, left: { unsent: unsure ? 0 : 1, unsure: unsure ? 1 : 0 } };
      expect({ answers, index, unsure: outbox.list()[0]?.mayHaveRun }).toEqual({
        answers,
        index,
        unsure,
      });
      await restart();
      expect({ answers, index, left: await sendBeforeSignOut(outbox) }).toEqual(expected);
    }
    await database.write(({ run }) => run("DELETE FROM outbox"));
    await restart();
  }
}, 120_000);

test.each(["taken back", "changed", "refused"])("once it is %s, nothing is unsure", async (how) => {
  const id = await unanswered(false, 2);
  expect(outbox.list()[0]?.mayHaveRun).toBe(true);
  if (how === "changed") await change(id, "Hello");
  if (how === "refused") {
    server.stops.set("sendMessage", "words_not_allowed");
    outbox.tryNow();
  }
  if (how === "taken back") await pass(3 * HOUR);
  await settle();
  expect(outbox.list()[0]?.mayHaveRun).toBe(false);
});

test("one that is still going after 30 seconds may have gone through, and goes once", async () => {
  server.stops.set("sendMessage", "not_checked_yet");
  await message("Hi");
  const onLeft = jest.fn();
  void sendBeforeSignOut(outbox).then(onLeft);
  await settle();
  await pass(5 * SECOND);
  server.stops.clear();
  server.holds = true;
  await pass(25 * SECOND);
  expect(states()).toEqual(["unchecked"]);
  expect(onLeft).toHaveBeenCalledWith({ unsent: 0, unsure: 1 });
  expect(leftBehindWords({ unsent: 0, unsure: 1 })).toBe("1 thing may have gone through already.");
  outbox.close();
  expect(outbox.list()[0]?.mayHaveRun).toBe(true);
  server.letGo();
  await restart();
  await pass(HOUR);
  expect(texts()).toEqual(["Hi"]);
  expect(outbox.list()).toEqual([]);
});

test("nobody sees one that just left as one that never did", async () => {
  server.losesAnswers = true;
  const seen: boolean[] = [];
  outbox.subscribe(() => {
    const [one] = outbox.list();
    if (one && server.asked.length > 0) seen.push(one.mayHaveRun);
  });
  await message("Hi");
  expect(new Set(seen)).toEqual(new Set([true]));
});
