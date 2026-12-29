import { isPhoneFull, OlderAppError, openDatabase } from "./database";
import { fakeSqlite, newFolder } from "./fake-sqlite";

jest.mock("expo-sqlite", () => jest.requireActual<object>("./fake-sqlite"));

const key = "ab".repeat(32);
const steps = ["CREATE TABLE notes (words TEXT NOT NULL)"];
let folder = "";

beforeEach(() => {
  folder = newFolder();
});

afterEach(() => {
  fakeSqlite.hasEncryption = true;
});

const open = (withSteps = steps, withKey = key) => openDatabase(folder, withKey, withSteps);
const add = "INSERT INTO notes VALUES (?)";
const all = "SELECT words FROM notes";

test("what was saved is there after the app closes and opens", async () => {
  const before = await open();
  await before.write(({ run }) => run(add, "Fence"));
  await before.close();
  const after = await open();
  expect(await after.read(all)).toEqual([{ words: "Fence" }]);
  await after.close();
});

test("a save that fails halfway leaves nothing behind, and the next one works", async () => {
  const database = await open();
  const half = database.write(async ({ run }) => {
    await run(add, "Half");
    throw new Error("Stopped");
  });
  await expect(half).rejects.toThrow("Stopped");
  await database.write(({ run }) => run(add, "Whole"));
  expect(await database.read(all)).toEqual([{ words: "Whole" }]);
  await database.close();
});

test("a read waits for the save before it, so it never sees half of one", async () => {
  const database = await open();
  const saving = database.write(async ({ run, read }) => {
    await run(add, "One");
    expect(await read(all)).toHaveLength(1);
    await run(add, "Two");
    return "done";
  });
  expect(await database.read(all)).toHaveLength(2);
  expect(await saving).toBe("done");
  await database.close();
});

test("closing waits for what was asked, then refuses the rest", async () => {
  const database = await open();
  const saving = database.write(({ run }) => run(add, "Last"));
  await database.close();
  await saving;
  await expect(database.read(all)).rejects.toThrow("closed");
  await expect(database.write(() => Promise.resolve())).rejects.toThrow("closed");
});

test("another key opens nothing, and the right one still works after it", async () => {
  await (await open()).close();
  await expect(open(steps, "cd".repeat(32))).rejects.toThrow("not a database");
  await (await open()).close();
});

test("a build without encryption saves nothing at all", async () => {
  fakeSqlite.hasEncryption = false;
  await expect(open()).rejects.toThrow("encrypt");
  fakeSqlite.hasEncryption = true;
  const database = await open([]);
  expect(await database.read("SELECT name FROM sqlite_master")).toEqual([]);
  await database.close();
});

test.each(["", "ab", "zz".repeat(32), `${key}'; DROP TABLE notes; --`])(
  "%j is not a key",
  async (notKey) => {
    await expect(open(steps, notKey)).rejects.toThrow("64 hex");
  },
);

test("a newer app adds its steps and keeps what was saved", async () => {
  const old = await open();
  await old.write(({ run }) => run(add, "Fence"));
  await old.close();
  const newer = await open([...steps, "ALTER TABLE notes ADD COLUMN town TEXT"]);
  expect(await newer.read("SELECT words, town FROM notes")).toEqual([
    { words: "Fence", town: null },
  ]);
  await newer.close();
});

test("an older app over newer data opens nothing and changes nothing", async () => {
  const newer = await open([...steps, "CREATE TABLE later (id TEXT)"]);
  await newer.write(({ run }) => run(add, "Fence"));
  await newer.close();
  await expect(open()).rejects.toThrow(OlderAppError);
  const again = await open([...steps, "CREATE TABLE later (id TEXT)"]);
  expect(await again.read(all)).toEqual([{ words: "Fence" }]);
  await again.close();
});

test("a step that fails leaves the data as it was", async () => {
  await (await open()).close();
  await expect(open([...steps, "CREATE TABLE extra (id TEXT)", "NOT SQL"])).rejects.toThrow();
  const database = await open();
  expect(await database.read("SELECT name FROM sqlite_master")).toEqual([{ name: "notes" }]);
  await database.close();
});

test("a full phone is told apart from other failures", () => {
  expect(isPhoneFull(new Error("Error code 13: database or disk is full"))).toBe(true);
  expect(isPhoneFull(new Error("Error code 5: database is locked"))).toBe(false);
  expect(isPhoneFull("full")).toBe(false);
});
