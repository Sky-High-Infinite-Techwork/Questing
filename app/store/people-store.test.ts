import { openDatabase } from "./database";
import { Directory, Paths } from "./fake-files";
import { getItemAsync, secureStore } from "./fake-secure-store";
import { createPeopleStore, type Store } from "./people-store";
import { steps } from "./tables";

jest.mock("expo-sqlite", () => jest.requireActual<object>("./fake-sqlite"));
jest.mock("expo-secure-store", () => jest.requireActual<object>("./fake-secure-store"));
jest.mock("expo-file-system", () => jest.requireActual<object>("./fake-files"));
jest.mock("expo-crypto", () => {
  let made = 0;
  return {
    getRandomBytesAsync: (size: number) => Promise.resolve(new Uint8Array(size).fill((made += 1))),
  };
});

const pat = "0b4a2f0e-7d0f-4d5e-9d0c-3f6f5f0a1b2c";
const sam = "1c5b3a1f-8e1a-4e6f-8e1d-4a7a6a1b2c3d";
const DAY = 24 * 60 * 60 * 1000;
const start = Date.parse("2026-12-26T12:00:00Z");

const folderOf = (accountId: string) => new Directory(Paths.document, "people", accountId);
/** Counts rows in `kept`, standing in for things that wait to be sent. */
const countUnsent = async ({ read }: Pick<Store, "read">) =>
  (await read("SELECT name FROM kept")).length;
const appStarts = () => createPeopleStore(countUnsent);

async function openFor(people: ReturnType<typeof appStarts>, accountId: string) {
  const opened = await people.open(accountId);
  if (!opened.ok) throw new Error(opened.why);
  return opened;
}

const add = (store: Store, name: string) =>
  store.write(({ run }) =>
    run("INSERT INTO kept VALUES (?, 'x', ?)", name, Date.now() + 1000 * DAY),
  );
const names = async (store: Store) =>
  (await store.read("SELECT name FROM kept ORDER BY name")).map((row) => row.name);
const records = () =>
  JSON.parse(secureStore.items.get("saved-keys") ?? "{}") as Record<string, { key: string | null }>;

beforeEach(() => {
  jest.spyOn(Date, "now").mockReturnValue(start);
  jest.useFakeTimers({ now: start, doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] });
  secureStore.items.clear();
  secureStore.isShut = false;
  const all = new Directory(Paths.document, "people");
  if (all.exists) all.delete();
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

function daysPass(days: number) {
  const later = Date.now() + days * DAY;
  jest.spyOn(Date, "now").mockReturnValue(later);
  jest.setSystemTime(later);
}

test("what a person saved is there after the app starts again", async () => {
  const before = appStarts();
  await add((await openFor(before, pat)).store, "form");
  const after = appStarts();
  await after.tidy(pat);
  expect(await names((await openFor(after, pat)).store)).toEqual(["form"]);
});

test("opening twice gives the same store", async () => {
  const people = appStarts();
  const [one, two] = await Promise.all([openFor(people, pat), openFor(people, pat)]);
  expect(two.store).toBe(one.store);
});

test("two people get different keys, and see nothing of each other's", async () => {
  const people = appStarts();
  const { store: pats } = await openFor(people, pat);
  await add(pats, "pat's form");
  const { store: sams } = await openFor(people, sam);
  expect(await names(sams)).toEqual([]);
  await expect(pats.read("SELECT 1")).rejects.toThrow("closed");
  expect(records()[pat]?.key).toMatch(/^[0-9a-f]{64}$/);
  expect(records()[pat]?.key).not.toBe(records()[sam]?.key);
});

test("a locked store refuses everything, and the same person gets it all back", async () => {
  const people = appStarts();
  const { store } = await openFor(people, pat);
  await add(store, "form");
  await people.lock();
  await expect(store.read("SELECT 1")).rejects.toThrow("closed");
  await expect(add(store, "late")).rejects.toThrow("closed");
  const again = await openFor(people, pat);
  expect(await names(again.store)).toEqual(["form"]);
  expect(again.neverSent).toBe(0);
});

test("after 30 days locked it is deleted, and the person hears how many never went until told", async () => {
  const people = appStarts();
  const { store } = await openFor(people, pat);
  await add(store, "one");
  await add(store, "two");
  await people.lock();

  daysPass(29);
  await appStarts().tidy(null);
  expect(folderOf(pat).exists).toBe(true);

  daysPass(1);
  await appStarts().tidy(null);
  expect(folderOf(pat).exists).toBe(false);
  expect(records()[pat]?.key).toBeNull();

  const back = appStarts();
  await back.tidy(null);
  const opened = await openFor(back, pat);
  expect(opened.neverSent).toBe(2);
  expect(await names(opened.store)).toEqual([]);
  // The app closed before they saw the line.
  const next = appStarts();
  expect((await openFor(next, pat)).neverSent).toBe(2);
  await next.toldThem(pat);
  expect((await openFor(appStarts(), pat)).neverSent).toBe(0);
});

test("the person who is signed in is never deleted, however long the app was closed", async () => {
  await add((await openFor(appStarts(), pat)).store, "form");
  daysPass(400);
  const people = appStarts();
  await people.tidy(pat);
  const { store } = await openFor(people, pat);
  expect(await store.read("SELECT name FROM kept")).toHaveLength(1);
});

test("a lock that could not be written down counts its 30 days from the next start", async () => {
  const people = appStarts();
  const { store } = await openFor(people, pat);
  secureStore.isShut = true;
  await people.lock();
  await expect(store.read("SELECT 1")).rejects.toThrow("closed");
  secureStore.isShut = false;
  daysPass(40);
  await appStarts().tidy(null);
  expect(folderOf(pat).exists).toBe(true);
  daysPass(30);
  await appStarts().tidy(null);
  expect(folderOf(pat).exists).toBe(false);
});

test("signing out deletes that person's folder and key, and nobody else's", async () => {
  const people = appStarts();
  await add((await openFor(people, sam)).store, "sam's form");
  const { store } = await openFor(people, pat);
  secureStore.items.set("end-keys", "kept");
  secureStore.items.set("session", "kept");
  await people.wipe(pat);
  await expect(store.read("SELECT 1")).rejects.toThrow("closed");
  expect(folderOf(pat).exists).toBe(false);
  expect(Object.keys(records())).toEqual([sam]);
  expect(secureStore.items.get("end-keys")).toBe("kept");
  expect(secureStore.items.get("session")).toBe("kept");
  expect(await names((await openFor(people, sam)).store)).toEqual(["sam's form"]);
});

test("signing out with the secure store shut still deletes the folder", async () => {
  const people = appStarts();
  await openFor(people, pat);
  secureStore.isShut = true;
  await people.wipe(pat);
  expect(folderOf(pat).exists).toBe(false);
  secureStore.isShut = false;
  await appStarts().tidy(null);
  expect(records()).toEqual({});
});

test("signing out while the keys can't be read leaves the other person's key alone", async () => {
  const people = appStarts();
  await add((await openFor(people, sam)).store, "sam's form");
  await openFor(people, pat);
  getItemAsync.mockRejectedValueOnce(new Error("Shut"));
  await people.wipe(pat);
  expect(folderOf(pat).exists).toBe(false);
  expect(await names((await openFor(people, sam)).store)).toEqual(["sam's form"]);
});

test("a new install clears the keys an iPhone kept, and a folder with no key is deleted", async () => {
  const people = appStarts();
  await openFor(people, pat);
  await openFor(people, sam);
  folderOf(pat).delete();
  const { [sam]: _lost, ...rest } = records();
  secureStore.items.set("saved-keys", JSON.stringify(rest));
  await appStarts().tidy(null);
  expect(records()).toEqual({});
  expect(folderOf(sam).exists).toBe(false);
});

test("a key that can't be read right now deletes nothing, and Try again works", async () => {
  await add((await openFor(appStarts(), pat)).store, "form");
  const people = appStarts();
  secureStore.isShut = true;
  await people.tidy(pat);
  expect(await people.open(pat)).toMatchObject({ ok: false, why: "shut" });
  secureStore.isShut = false;
  expect(await names((await openFor(people, pat)).store)).toEqual(["form"]);
});

test("damaged keys delete nothing by themselves, and Start fresh works", async () => {
  await openFor(appStarts(), pat);
  secureStore.items.set("saved-keys", "{");
  const people = appStarts();
  await people.tidy(pat);
  expect(folderOf(pat).exists).toBe(true);
  expect(await people.open(pat)).toMatchObject({ ok: false, why: "shut" });
  await people.wipe(pat);
  expect(await names((await openFor(people, pat)).store)).toEqual([]);
});

test("an older app over newer data deletes nothing, even after 30 days locked", async () => {
  const people = appStarts();
  await openFor(people, pat);
  await people.lock();
  const key = records()[pat]?.key ?? "";
  const newer = await openDatabase(folderOf(pat).uri, key, [...steps, "CREATE TABLE later (id)"]);
  await newer.close();
  daysPass(31);
  const older = appStarts();
  await older.tidy(null);
  expect(folderOf(pat).exists).toBe(true);
  expect(await older.open(pat)).toMatchObject({ ok: false, why: "older app" });
});

test("an account id can't point at another folder", async () => {
  const people = appStarts();
  expect(await people.open("../people")).toMatchObject({ ok: false, why: "shut" });
  await expect(people.wipe("..")).rejects.toThrow("account id");
});
