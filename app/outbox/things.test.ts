// Saves things in a real database, and checks what each one may still become.
import { openDatabase } from "../store/database";
import { newFolder } from "../store/fake-sqlite";
import { steps } from "../store/tables";
import type { QueuedAction } from "./kinds";
import { describeThings, firstInLines, isPastLimit } from "./states";
import * as saved from "./things";
import type { AboutAction } from "./things";

jest.mock("expo-sqlite", () => jest.requireActual<object>("../store/fake-sqlite"));
jest.mock("expo-crypto", () => {
  const { randomUUID } = jest.requireActual<{ randomUUID: () => string }>("node:crypto");
  return { randomUUID };
});

const fence = "11111111-1111-4111-8111-111111111111";
const lawn = "22222222-2222-4222-8222-222222222222";
const key = "ab".repeat(32);
const about = (questId: string) => ({ questId, words: { name: "your save" }, refreshes: [] });

const open = (folder = newFolder()) => openDatabase(folder, key, steps);

/** Saves one, and gives it back as it was read. */
async function add(database: Awaited<ReturnType<typeof open>>, questId = fence) {
  const id = await saved.addThing(database, "saveQuest", { questId }, about(questId));
  const thing = (await saved.readThings(database)).find((one) => one.id === id);
  if (!thing) throw new Error("It wasn't saved.");
  return thing;
}

test("what was saved is all there after the app closes, in the order it was made", async () => {
  const folder = newFolder();
  const before = await open(folder);
  const things = [await add(before), await add(before, lawn), await add(before)];
  await before.close();
  const after = await open(folder);
  expect(await saved.readThings(after)).toEqual(things);
  expect(things[0]).toMatchObject({ input: { questId: fence }, stage: "new" });
  expect(new Set(things.map(({ requestId }) => requestId)).size).toBe(3);
  await after.close();
});

test("one that may have been sent keeps its request id, and can't be changed or deleted", async () => {
  const database = await open();
  const thing = await add(database);
  expect(await saved.markSent(database, thing)).toBe(true);
  expect(await saved.changeInput(database, thing, { questId: lawn })).toBe(false);
  expect(await saved.startAgain(database, thing)).toBe(false);
  expect(await saved.deleteUnsent(database, thing)).toBe(false);
  expect(await saved.readThings(database)).toEqual([{ ...thing, stage: "sent" }]);
  await database.close();
});

test("a send that started before the person changed it does nothing", async () => {
  const database = await open();
  const old = await add(database);
  expect(await saved.changeInput(database, old, { questId: lawn })).toBe(true);
  expect(await saved.markSent(database, old)).toBe(false);
  const [now] = await saved.readThings(database);
  expect(now).toMatchObject({ id: old.id, input: { questId: lawn }, stage: "new" });
  expect(now?.happenedAt).toBe(old.happenedAt);
  await database.close();
});

test("a change the app couldn't read back changes nothing, whatever stage it is in", async () => {
  const database = await open();
  const thing = await add(database);
  const wrong = { questId: "that one" };
  const was = await saved.readThings(database);
  await expect(saved.changeInput(database, thing, wrong)).rejects.toThrow();
  await expect(saved.nameFiles(database, thing, wrong)).rejects.toThrow();
  expect(await saved.readThings(database)).toEqual(was);
  await saved.markSent(database, thing);
  await saved.markUnchecked(database, thing, "not_checked");
  const unchecked = await saved.readThings(database);
  await expect(saved.changeUnchecked(database, thing, wrong)).rejects.toThrow();
  expect(await saved.readThings(database)).toEqual(unchecked);
  await database.close();
});

test("each answer moves it on, and an answer that comes late changes nothing", async () => {
  const database = await open();
  const thing = await add(database);
  const now = async () => (await saved.readThings(database))[0];
  await saved.markSent(database, thing);
  await saved.putBack(database, thing);
  expect(await now()).toEqual(thing);
  await saved.markSent(database, thing);
  await saved.countErrors(database, thing, 5);
  expect(describeThings(await saved.readThings(database), new Set(), 0)[0]?.state.at).toBe(
    "failed",
  );
  await saved.markTakenBack(database, thing);
  const again = await now();
  expect(again).toEqual({ ...thing, requestId: again?.requestId });
  expect(again?.requestId).not.toBe(thing.requestId);
  expect(await saved.markDone(database, thing)).toBe(false);
  expect(await saved.deleteAnswered(database, thing)).toBe(false);
  expect(await now()).toEqual(again);
  await database.close();
});

test("only the first for each quest may go, and one that went through holds nobody", async () => {
  const database = await open();
  const first = await add(database);
  const second = await add(database);
  const other = await add(database, lawn);
  const lines = async () => firstInLines(await saved.readThings(database)).map(({ id }) => id);
  expect(await lines()).toEqual([first.id, other.id]);
  await saved.markSent(database, first);
  await saved.markDone(database, first);
  expect(await lines()).toEqual([second.id, other.id]);
  await database.close();
});

test("without a limit it asks first after 30 days", async () => {
  const database = await open();
  const thing = await add(database);
  const day = 24 * 60 * 60 * 1000;
  expect(isPastLimit(thing, Date.now() + 29 * day)).toBe(false);
  expect(isPastLimit(thing, Date.now() + 31 * day)).toBe(true);
  await database.close();
});

test("one this app can't read stops nothing, and still counts as unsent", async () => {
  const database = await open();
  await add(database);
  await add(database, lawn);
  await database.write(({ run }) =>
    run("UPDATE outbox SET action = 'fromTheFuture' WHERE quest_id = ?", fence),
  );
  const broken = await add(database, lawn);
  await database.write(({ run }) => run("UPDATE outbox SET input = '{' WHERE id = ?", broken.id));
  expect((await saved.readThings(database)).map(({ questId }) => questId)).toEqual([lawn]);
  expect(await saved.countUnsent(database)).toBe(3);
  await database.close();
});

test("each one shows where it stands, and only its own quest waits for it", async () => {
  const database = await open();
  const first = await add(database);
  await add(database);
  await add(database, lawn);
  await saved.markSent(database, first);
  await saved.markRefused(database, first, "This quest is closed.");
  const things = await saved.readThings(database);
  expect(describeThings(things, new Set([3]), Date.now()).map(({ state }) => state)).toEqual([
    { at: "refused", reason: "This quest is closed." },
    { at: "held", first: { id: first.id, name: "your save", isRefused: true } },
    { at: "sending" },
  ]);
  await database.close();
});

test("a sign-up or a silent alarm can't be saved for later, and an application needs a limit", () => {
  // These lines only compile while the types refuse them.
  const signUp: "signUp" extends QueuedAction ? never : true = true;
  const sendSilentPanic: "sendSilentPanic" extends QueuedAction ? never : true = true;
  const needsLimit: ReturnType<typeof about> extends AboutAction<"applyToQuest"> ? never : true =
    true;
  expect([signUp, sendSilentPanic, needsLimit]).toEqual([true, true, true]);
});
