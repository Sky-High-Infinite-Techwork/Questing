// Opens photos from a stand-in server and store, and from the copies on this phone.
import { Directory } from "expo-file-system";

import { createFakeServer, type FakeServer, refusal } from "../outbox/fake-server";
import { type Database, openDatabase } from "../store/database";
import { newFolder } from "../store/fake-sqlite";
import { steps } from "../store/tables";
import { type Files, openFiles } from "./open-files";
import { addPhoto, findFile, keepAsCopies, markSent, onDisk } from "./phone-files";

jest.mock("expo-sqlite", () => jest.requireActual<object>("../store/fake-sqlite"));
jest.mock("expo-file-system", () => jest.requireActual<object>("../store/fake-files"));
jest.mock("expo-crypto", () => {
  const { randomUUID } = jest.requireActual<{ randomUUID: () => string }>("node:crypto");
  return { randomUUID };
});

const HOUR = 60 * 60 * 1000;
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

function pass(ms: number) {
  const now = Date.now() + ms;
  jest.spyOn(Date, "now").mockReturnValue(now);
}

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
    if (url.startsWith("https://store.test")) throw new TypeError("Network request failed");
    return fetch(url, options);
  }) as typeof globalThis.fetch);
  await files.load(fileId);
  expect(files.look(fileId)).toEqual({ status: "failed", why: "noSignal" });
  expect(await findFile(store, fileId)).toBeNull();
});

test("after a day the server is asked again, and a no takes the copy from the phone", async () => {
  await files.load(fileId);
  pass(23 * HOUR);
  await files.load(fileId);
  expect(server.asked).toHaveLength(1);
  pass(2 * HOUR);
  await files.load(fileId);
  await files.load(fileId);
  expect(server.asked).toHaveLength(2);

  pass(25 * HOUR);
  server.says(refusal("server_error"));
  await files.load(fileId);
  expect(files.look(fileId)).toMatchObject({ status: "ready" });
  server.files.delete(fileId);
  await files.load(fileId);
  expect(files.look(fileId)).toEqual({ status: "gone" });
  expect(onDisk(store, fileId).exists).toBe(false);
});

test("a photo that waits to be sent shows, and nobody is asked about it", async () => {
  const added = await addPhoto(store, picture);
  if (!added.ok) throw new Error(added.why);
  const { id } = added;
  files.watch(id, () => {});
  await files.load(id);
  expect(files.look(id)).toEqual({ status: "ready", uri: onDisk(store, id).uri });
  await markSent(store, id, fileId);
  await keepAsCopies(store, { fileId });
  await files.load(fileId);
  expect(files.look(fileId)).toEqual({ status: "ready", uri: onDisk(store, id).uri });
  expect(server.asked).toEqual([]);
});

test("a store that is closed for a while is not the same as a photo that is gone", async () => {
  server.says(refusal("provider_unavailable"));
  await files.load(fileId);
  expect(files.look(fileId)).toEqual({ status: "failed", why: "failed" });
});

test("a link that isn't safe is not used", async () => {
  const link = {
    contentType: "image/jpeg",
    openUrl: "http://localhost:1/photo",
    expiresAt: "2027-01-04T19:00:00Z",
  };
  server.says({ ok: true, data: link });
  await files.load(fileId);
  expect(files.look(fileId)).toEqual({ status: "failed", why: "failed" });
  expect(fetch).toHaveBeenCalledTimes(1);
});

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
