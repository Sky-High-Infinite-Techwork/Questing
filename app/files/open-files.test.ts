// Opens photos from a stand-in server and store, and from the copies on this phone.
import { Directory, File } from "expo-file-system";

import { createFakeServer, type FakeServer, refusal } from "../outbox/fake-server";
import { type Database, openDatabase } from "../store/database";
import { newFolder } from "../store/fake-sqlite";
import { steps } from "../store/tables";
import { type Files, openFiles } from "./open-files";
import { addPhoto, findFile, keepAsCopies, markSent, onDisk, tidyFiles } from "./phone-files";

jest.mock("expo-sqlite", () => jest.requireActual<object>("../store/fake-sqlite"));
jest.mock("expo-file-system", () => jest.requireActual<object>("../store/fake-files"));
jest.mock("expo-crypto", () => {
  const { randomUUID } = jest.requireActual<{ randomUUID: () => string }>("node:crypto");
  return { randomUUID };
});

const pat = "0b4a2f0e-7d0f-4d5e-9d0c-3f6f5f0a1b2c";
const fileId = "f0000000-0000-4000-8000-000000000001";
const picture = new Uint8Array([1, 2, 3]);

let database: Database;
let store: Parameters<typeof openFiles>[0]["store"];
let server: FakeServer;
let files: Files;
const onSignInEnded = jest.fn();
const onUpdateNeeded = jest.fn();

function open() {
  const signIn = { accountId: pat, token: "pat-token" };
  const serverUrl = server.address;
  return openFiles({ store, signIn, serverUrl, onSignInEnded, onUpdateNeeded });
}

beforeEach(async () => {
  onSignInEnded.mockReset();
  onUpdateNeeded.mockReset();
  server = createFakeServer();
  server.files.set(fileId, picture);
  jest.spyOn(globalThis, "fetch").mockImplementation(server.fetch as typeof fetch);
  const folder = newFolder();
  database = await openDatabase(folder, "ab".repeat(32), steps);
  const { read, write } = database;
  store = { accountId: pat, folder: new Directory(`file://${folder}`), read, write };
  files = open();
  files.watch(fileId, () => {});
});

afterEach(async () => {
  files.close();
  await database.close();
  jest.restoreAllMocks();
});

test("a photo is loaded once, and after that it opens with no signal", async () => {
  expect(files.look(fileId)).toEqual({ status: "opening" });
  await files.load(fileId);
  const { uri } = onDisk(store, fileId);
  expect(files.look(fileId)).toEqual({ status: "ready", uri });
  expect([...(await onDisk(store, fileId).bytes())]).toEqual([1, 2, 3]);
  expect(server.asked[0]?.token).toBe("Bearer pat-token");

  files.close();
  server.hasSignal = false;
  files = open();
  files.watch(fileId, () => {});
  await files.load(fileId);
  expect(files.look(fileId)).toEqual({ status: "ready", uri });
});

test("with no signal and no copy it says so, and loads once there is one", async () => {
  server.hasSignal = false;
  await files.load(fileId);
  expect(files.look(fileId)).toEqual({ status: "failed", why: "noSignal" });
  server.hasSignal = true;
  await files.load(fileId);
  expect(files.look(fileId)).toMatchObject({ status: "ready" });
});

test("a load that stopped halfway leaves nothing that shows", async () => {
  const { fetch } = server;
  jest.spyOn(globalThis, "fetch").mockImplementation((async (
    url: string,
    options: Parameters<typeof fetch>[1],
  ) => {
    if (url.startsWith(`${server.address}/files/`)) throw new TypeError("Network request failed");
    return fetch(url, options);
  }) as typeof globalThis.fetch);
  await files.load(fileId);
  expect(files.look(fileId)).toEqual({ status: "failed", why: "noSignal" });
  expect(await findFile(store, fileId)).toBeNull();
});

test("each time it opens the server is asked, while the copy shows, and isn't loaded again", async () => {
  await files.load(fileId);
  server.holds = true;
  const loading = files.load(fileId);
  while (server.asked.length < 2) await new Promise((resolve) => setTimeout(resolve, 1));
  expect(files.look(fileId)).toMatchObject({ status: "ready" });
  server.letGo();
  await loading;
  expect(files.look(fileId)).toMatchObject({ status: "ready" });
  expect(server.asked.map(({ name }) => name)).toEqual(["openFile", "openFile"]);
  expect(fetch).toHaveBeenCalledTimes(3);
});

test("only a no takes the copy from the phone, even one that was loaded a moment ago", async () => {
  await files.load(fileId);
  server.hasSignal = false;
  await files.load(fileId);
  expect(files.look(fileId)).toMatchObject({ status: "ready" });
  server.hasSignal = true;
  server.says(refusal("server_error"));
  await files.load(fileId);
  expect(files.look(fileId)).toMatchObject({ status: "ready" });
  server.files.delete(fileId);
  await files.load(fileId);
  expect(files.look(fileId)).toEqual({ status: "gone" });
  expect(onDisk(store, fileId).exists).toBe(false);
});

/** As if the app started again: the same folder and database, and nothing remembered. */
async function startAgain() {
  files.close();
  await tidyFiles(store);
  files = open();
  files.watch(fileId, () => {});
}

const fails = () => Promise.reject(new Error("The phone couldn't save."));

test("a phone that can't note when a copy was opened still asks, and a no takes the copy", async () => {
  await files.load(fileId);
  await startAgain();
  server.files.delete(fileId);
  jest.spyOn(store, "write").mockImplementationOnce(fails);
  await files.load(fileId);
  expect(files.look(fileId)).toEqual({ status: "gone" });
  expect(onDisk(store, fileId).exists).toBe(false);
});

test("nobody is asked when it closes while that note fails", async () => {
  await files.load(fileId);
  await startAgain();
  server.asked.length = 0;
  jest.spyOn(store, "write").mockImplementationOnce(() => {
    files.close();
    return fails();
  });
  await files.load(fileId);
  expect(server.asked).toEqual([]);
});

test("a copy that shows is hidden when the phone can't read, and asked about at the next look", async () => {
  await files.load(fileId);
  server.files.delete(fileId);
  jest.spyOn(store, "read").mockImplementationOnce(fails);
  await files.load(fileId);
  expect(files.look(fileId)).toEqual({ status: "failed", why: "failed" });
  await files.load(fileId);
  expect(files.look(fileId)).toEqual({ status: "gone" });
  expect(onDisk(store, fileId).exists).toBe(false);
});

test.each(["its name here", "the server's name"])(
  "a photo accepted while it shows is never taken for one that still waits, by %s",
  async (name) => {
    const added = await addPhoto(store, picture);
    if (!added.ok) throw new Error(added.why);
    if (name !== "its name here") await markSent(store, added.id, fileId);
    const id = name === "its name here" ? added.id : fileId;
    files.watch(id, () => {});
    await files.load(id);
    expect(files.look(id)).toMatchObject({ status: "ready" });
    expect(server.asked).toEqual([]);

    await markSent(store, added.id, fileId);
    await keepAsCopies(store, { fileId });
    server.files.delete(fileId);
    jest.spyOn(store, "read").mockImplementationOnce(fails);
    await files.load(id);
    expect(files.look(id)).toEqual({ status: "failed", why: "failed" });
    await files.load(id);
    expect(files.look(id)).toEqual({ status: "gone" });
    expect(onDisk(store, added.id).exists).toBe(false);
  },
);

test("a photo that waits to be sent is kept when the phone can't read, and shows at the next look", async () => {
  const added = await addPhoto(store, picture);
  if (!added.ok) throw new Error(added.why);
  files.watch(added.id, () => {});
  await files.load(added.id);
  jest.spyOn(store, "read").mockImplementationOnce(fails);
  await files.load(added.id);
  expect(files.look(added.id)).toEqual({ status: "failed", why: "failed" });
  expect(onDisk(store, added.id).exists).toBe(true);
  await files.load(added.id);
  expect(files.look(added.id)).toMatchObject({ status: "ready" });
  expect(server.asked).toEqual([]);
});

test.each(["row", "file"])(
  "a copy the server said no to never shows again, even when its %s can't be deleted",
  async (stuck) => {
    await files.load(fileId);
    server.files.delete(fileId);
    const failing =
      stuck === "row"
        ? jest.spyOn(store, "write").mockImplementation(fails)
        : jest.spyOn(File.prototype, "delete").mockImplementation(() => {
            throw new Error("The phone couldn't delete.");
          });
    await files.load(fileId);
    expect(files.look(fileId)).toEqual({ status: "gone" });
    server.hasSignal = false;
    await files.load(fileId);
    expect(files.look(fileId)).toEqual({ status: "failed", why: "noSignal" });
    failing.mockRestore();
    await startAgain();
    await files.load(fileId);
    expect(files.look(fileId)).toEqual({ status: "failed", why: "noSignal" });
    expect(onDisk(store, fileId).exists).toBe(false);
    expect(await store.read("SELECT * FROM files")).toEqual([]);
  },
);

test("a photo that waits to be sent shows, and nobody is asked about it until it was", async () => {
  const added = await addPhoto(store, picture);
  if (!added.ok) throw new Error(added.why);
  const { id } = added;
  files.watch(id, () => {});
  await files.load(id);
  expect(files.look(id)).toEqual({ status: "ready", uri: onDisk(store, id).uri });
  await markSent(store, id, fileId);
  await files.load(id);
  expect(server.asked).toEqual([]);
  await keepAsCopies(store, { fileId });
  await files.load(fileId);
  expect(files.look(fileId)).toEqual({ status: "ready", uri: onDisk(store, id).uri });
  expect(server.asked.map(({ input }) => input)).toEqual([{ fileId }]);
});

test("a store that is closed for a while is not the same as a photo that is gone", async () => {
  server.says(refusal("provider_unavailable"));
  await files.load(fileId);
  expect(files.look(fileId)).toEqual({ status: "failed", why: "failed" });
});

test.each(["http://localhost:1/photo", "https://elsewhere.test/photo"])(
  "a link to %s is not used",
  async (openUrl) => {
    const link = {
      contentType: "image/jpeg",
      openUrl,
      expiresAt: "2027-01-04T19:00:00Z",
    };
    server.says({ ok: true, data: link });
    await files.load(fileId);
    expect(files.look(fileId)).toEqual({ status: "failed", why: "failed" });
    expect(fetch).toHaveBeenCalledTimes(1);
  },
);

test.each([
  ["not_signed_in", onSignInEnded],
  ["update_needed", onUpdateNeeded],
])("%s stops everything", async (code, told) => {
  server.says(refusal(code));
  await files.load(fileId);
  await files.load(fileId);
  expect(told).toHaveBeenCalledTimes(1);
  expect(server.asked).toHaveLength(1);
});

test("nothing shows or stays after it closes, and someone else's sign-in is refused", async () => {
  server.holds = true;
  const loading = files.load(fileId);
  while (server.asked.length === 0) await new Promise((resolve) => setTimeout(resolve, 1));
  files.close();
  server.letGo();
  await loading;
  expect(await findFile(store, fileId)).toBeNull();
  store = { ...store, accountId: "sam" };
  expect(open).toThrow("same person");
});
