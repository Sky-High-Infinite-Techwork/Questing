// Keeps, finds and deletes photos in a real folder and database on this computer.
import { Directory, File, Paths } from "expo-file-system";

import { type Database, openDatabase } from "../store/database";
import { newFolder } from "../store/fake-sqlite";
import { steps } from "../store/tables";
import {
  addCopy,
  addPhoto,
  deleteUnneeded,
  type FileStore,
  findFile,
  keepAsCopies,
  makeFolder,
  markOpened,
  markSent,
  onDisk,
  tidyFiles,
} from "./phone-files";

jest.mock("expo-sqlite", () => jest.requireActual<object>("../store/fake-sqlite"));
jest.mock("expo-file-system", () => jest.requireActual<object>("../store/fake-files"));
jest.mock("expo-crypto", () => {
  const { randomUUID } = jest.requireActual<{ randomUUID: () => string }>("node:crypto");
  return { randomUUID };
});

const DAY = 24 * 60 * 60 * 1000;
const picture = new Uint8Array([1, 2, 3]);
let database: Database;
let store: FileStore;

beforeEach(async () => {
  const folder = newFolder();
  database = await openDatabase(folder, "ab".repeat(32), steps);
  store = { folder: new Directory(`file://${folder}`), read: database.read, write: database.write };
});

afterEach(async () => {
  await database.close();
  jest.restoreAllMocks();
});

async function photo() {
  const added = await addPhoto(store, picture);
  if (!added.ok) throw new Error(added.why);
  return added.id;
}

async function copy(fileId: string, megabytes = 0) {
  makeFolder(store);
  await onDisk(store, fileId).write(new Uint8Array(megabytes * 1024 * 1024 + 1));
  await addCopy(store, fileId);
  await store.write(({ run }) => run("UPDATE files SET opened_at = opened_at - 1000"));
}

/** A form that isn't finished, as useKept saves it. */
const keep = (value: unknown) =>
  store.write(({ run }) => run("INSERT INTO kept VALUES ('form', ?, 1e15)", JSON.stringify(value)));

const later = (days: number) => {
  const now = Date.now();
  jest.spyOn(Date, "now").mockReturnValue(now + days * DAY);
};

test("a full phone says so, and nothing half-saved stays", async () => {
  jest.spyOn(File.prototype, "write").mockImplementation(() => {
    throw new Error("No space left");
  });
  jest.replaceProperty(Paths, "availableDiskSpace", 10);
  expect(await addPhoto(store, picture)).toEqual({ ok: false, why: "full" });
  jest.replaceProperty(Paths, "availableDiskSpace", 1e9);
  expect(await addPhoto(store, picture)).toEqual({ ok: false, why: "failed" });
  expect(await store.read("SELECT * FROM files")).toEqual([]);
});

test("photos from before a newer app stay", async () => {
  const folder = newFolder();
  const key = "ab".repeat(32);
  const older = await openDatabase(folder, key, steps.slice(0, 5));
  await older.write(({ run }) => run("INSERT INTO files VALUES ('old', NULL, 1, 3, 1, 0)"));
  await older.close();
  const newer = await openDatabase(folder, key, steps);
  const kept = { folder: new Directory(`file://${folder}`), read: newer.read, write: newer.write };
  makeFolder(kept);
  await onDisk(kept, "old").write(picture);
  expect(await findFile(kept, "old")).toEqual({
    id: "old",
    fileId: null,
    isWaiting: true,
    size: 3,
  });
  await newer.close();
});

test("the oldest copies go when they no longer fit, and one that a form uses stays", async () => {
  await copy("used", 120);
  await keep({ photo: "used" });
  await copy("opened-again", 120);
  await copy("oldest", 120);
  await markOpened(store, "opened-again");
  await copy("new", 120);
  const ids = ["used", "opened-again", "oldest", "new"];
  const here = await Promise.all(ids.map((id) => findFile(store, id)));
  expect(here.map((file) => file?.id)).toEqual(["used", "opened-again", undefined, "new"]);
  expect(onDisk(store, "oldest").exists).toBe(false);
});

test("a photo of theirs is never deleted to make room, and is a copy once it was accepted", async () => {
  const id = await photo();
  await copy("big", 299);
  await copy("bigger", 299);
  expect(await findFile(store, id)).toMatchObject({ isWaiting: true });
  await keepAsCopies(store, { fileId: id });
  expect(await findFile(store, id)).toMatchObject({ isWaiting: false });
});

test("an accepted photo counts as a copy before it is marked as one", async () => {
  const id = await photo();
  await store.write(({ run }) =>
    run(
      `INSERT INTO outbox (request_id, action, input, happened_at, words, refreshes, limit_ms, ask_at,
        stage, reason, errors) VALUES ('', 'addProof', ?, '', '', '', 0, 0, 'done', '', 0)`,
      JSON.stringify({ photo: id }),
    ),
  );
  expect(await findFile(store, id)).toMatchObject({ isWaiting: false });
  await deleteUnneeded(store, { photo: id });
  later(2);
  await tidyFiles(store);
  expect(await findFile(store, id)).not.toBeNull();
  await copy("big", 299);
  await copy("bigger", 299);
  expect(await findFile(store, id)).toBeNull();
});

test("an accepted photo is a copy, and stays while a form still uses it", async () => {
  const id = await photo();
  await keep({ photos: [id] });
  await keepAsCopies(store, { photo: id });
  expect(await findFile(store, id)).toMatchObject({ isWaiting: false });
  await copy("big", 299);
  await copy("bigger", 299);
  expect(await findFile(store, id)).not.toBeNull();
});

test("a photo that a form still uses stays when what it was in goes", async () => {
  const [used, unused] = [await photo(), await photo()];
  await keep({ photos: [used] });
  await deleteUnneeded(store, { photos: [used, unused] });
  expect(await findFile(store, used)).not.toBeNull();
  expect(await findFile(store, unused)).toBeNull();
});

test("a start clears files nobody knows, and photos nothing uses after a day", async () => {
  await tidyFiles(store); // Nothing was ever saved.
  const [used, unused] = [await photo(), await photo()];
  await keep({ photos: [used] });
  await copy("copy");
  await onDisk(store, "half-loaded").write(picture);
  await tidyFiles(store);
  expect(onDisk(store, "half-loaded").exists).toBe(false);
  expect(await findFile(store, unused)).not.toBeNull();
  later(2);
  await tidyFiles(store);
  expect(await findFile(store, unused)).toBeNull();
  expect(await findFile(store, used)).not.toBeNull();
  expect(await findFile(store, "copy")).not.toBeNull();
});

test("a row whose file is gone doesn't hide a newer copy, and a start clears it", async () => {
  const id = await photo();
  await markSent(store, id, "sent");
  await keepAsCopies(store, { photo: "sent" });
  onDisk(store, id).delete();
  expect(await findFile(store, "sent")).toBeNull();
  await copy("sent");
  expect(await findFile(store, "sent")).toMatchObject({ id: "sent" });
  await tidyFiles(store);
  expect(await store.read("SELECT id FROM files")).toEqual([{ id: "sent" }]);
});

test("a file id can't point outside the folder", () => {
  expect(() => onDisk(store, "../questing")).toThrow("not a file id");
});
