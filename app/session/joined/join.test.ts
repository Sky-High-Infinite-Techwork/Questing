import { Directory, Paths } from "expo-file-system";

import { createFakeServer } from "../../outbox/fake-server";
import * as outboxes from "../../outbox/outbox";
import { secureStore } from "../../store/fake-secure-store";
import { createPeopleStore, type PeopleStore } from "../../store/people-store";
import { createJoin } from "./join";

jest.mock("../../outbox/while-closed", () => ({ wakeWhileWaiting: () => jest.fn() }));
jest.mock("expo-network", () => ({ addNetworkStateListener: () => ({ remove: jest.fn() }) }));
jest.mock("expo-secure-store", () => jest.requireActual<object>("../../store/fake-secure-store"));
jest.mock("expo-sqlite", () => jest.requireActual<object>("../../store/fake-sqlite"));
jest.mock("expo-file-system", () => jest.requireActual<object>("../../store/fake-files"));
jest.mock("expo-crypto", () => jest.requireActual<object>("../../store/fake-crypto"));

const robin = "5f0c2f3e-7f0b-4a55-9d55-0f6b0c1d2e3f";
const wren = "0b4a2f0e-7d0f-4d5e-9d0c-3f6f5f0a1b2c";
const all = new Directory(Paths.document, "people");
const folderOf = (accountId: string) => new Directory(all, accountId);
const flush = () =>
  new Promise((resolve) =>
    setImmediate(() => {
      resolve(null);
    }),
  );

let people: PeopleStore;
/** Whose sign-in counts now. */
let signedIn: string;

function join(accountId: string, over: Partial<PeopleStore> = {}) {
  signedIn = accountId;
  return createJoin({
    people: { ...people, ...over },
    session: { accountId, sessionToken: `token of ${accountId}` },
    serverUrl: "https://questing.test",
    isCurrent: () => signedIn === accountId,
    onSignInEnded: jest.fn(),
  });
}

/** Everything that is open, or a failed test. */
function thingsOf({ look }: ReturnType<typeof join>) {
  const joined = look();
  if (joined.at !== "open") throw new Error(`It is ${joined.at}.`);
  return joined.things;
}

beforeEach(() => {
  jest.spyOn(globalThis, "fetch").mockImplementation(createFakeServer().fetch as typeof fetch);
  secureStore.items.clear();
  secureStore.isShut = false;
  if (all.exists) all.delete();
  people = createPeopleStore(() => Promise.resolve(0));
});

afterEach(async () => {
  await people.lock();
  jest.restoreAllMocks();
});

test("a sign-in that ends while the store opens shows nothing, and leaves the store locked", async () => {
  const lock = jest.fn(people.lock);
  const joined = join(robin, { lock });
  const opened = jest.spyOn(outboxes, "openOutbox");
  const opening = joined.open();
  signedIn = wren; // The screens hear it a moment later.
  await opening;
  joined.close();
  await lock.mock.results[0]?.value;
  expect(joined.look()).toEqual({ at: "opening" });
  expect(opened).not.toHaveBeenCalled();
  expect(secureStore.items.get("saved-keys")).toContain('"lockedAt":"2');
});

test("an outbox that opens too late is closed, and never shown", async () => {
  let letGo = () => {};
  const late = new Promise<void>((resolve) => (letGo = resolve));
  const real = outboxes.openOutbox;
  const close = jest.fn();
  jest.spyOn(outboxes, "openOutbox").mockImplementationOnce(async (setup) => {
    const outbox = await real(setup);
    await late;
    return {
      ...outbox,
      close: () => {
        close();
        outbox.close();
      },
    };
  });
  const joined = join(robin);
  const opening = joined.open();
  while (!folderOf(robin).exists) await flush();
  await flush();
  joined.close();
  letGo();
  await opening;
  expect(close).toHaveBeenCalledTimes(1);
  expect(joined.look()).toEqual({ at: "opening" });
});

test("closing locks the store, and what was open sends and reads nothing any more", async () => {
  const lock = jest.fn(people.lock);
  const joined = join(robin, { lock });
  await joined.open();
  const { store, send } = thingsOf(joined);
  joined.close();
  await lock.mock.results[0]?.value;
  await expect(store.read("SELECT 1")).rejects.toThrow();
  expect(await send("loadMyAccount", {})).toMatchObject({ ok: false, code: "not_signed_in" });
  expect(fetch).not.toHaveBeenCalled();
  expect(folderOf(robin).exists).toBe(true);
});

test("a store that can't open says so, and Try again opens it", async () => {
  const joined = join(robin);
  secureStore.isShut = true;
  await joined.open();
  expect(joined.look()).toMatchObject({ at: "cannot open" });
  secureStore.isShut = false;
  await joined.open();
  expect(thingsOf(joined).store.accountId).toBe(robin);
});

test("Start fresh deletes only this person's things", async () => {
  await join(wren).open();
  const joined = join(robin);
  await joined.open();
  await thingsOf(joined).store.write(({ run }) => run("CREATE TABLE mine (id TEXT)"));
  await joined.startFresh();
  await expect(thingsOf(joined).store.read("SELECT * FROM mine")).rejects.toThrow("no such table");
  expect(folderOf(wren).exists).toBe(true);
});

test("a failed Start fresh opens nothing", async () => {
  const open = jest.fn(people.open);
  const joined = join(robin, { open, wipe: () => Promise.reject(new Error("Shut")) });
  await joined.startFresh();
  expect(joined.look()).toMatchObject({ at: "cannot open" });
  expect(open).not.toHaveBeenCalled();
});

test("an outbox that fails closes and locks the store, and the person is told", async () => {
  jest.spyOn(outboxes, "openOutbox").mockRejectedValueOnce(new Error("Damaged"));
  const lock = jest.fn(people.lock);
  const joined = join(robin, { lock });
  await joined.open();
  expect(joined.look()).toMatchObject({ at: "cannot open" });
  expect(lock).toHaveBeenCalledTimes(1);
});

test("an outbox that fails after someone else signed in changes nothing for them", async () => {
  let fail = () => {};
  const failing = new Promise<never>((_, reject) => {
    fail = () => {
      reject(new Error("Damaged"));
    };
  });
  const opened = jest.spyOn(outboxes, "openOutbox").mockReturnValueOnce(failing);
  const first = join(robin);
  const opening = first.open();
  while (opened.mock.calls.length === 0) await flush();
  first.close();
  const second = join(wren);
  await second.open();
  fail();
  await opening;
  expect(first.look()).toEqual({ at: "opening" });
  await expect(thingsOf(second).store.read("SELECT 1")).resolves.toHaveLength(1);
});
