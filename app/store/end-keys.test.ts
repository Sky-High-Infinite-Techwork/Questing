import { endLater, keepEndKey, moveEndKeyHere, readKeysToEnd, removeKeyToEnd } from "./end-keys";
import {
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  secureStore,
  setItemAsync,
} from "./fake-secure-store";

jest.mock("expo-secure-store", () => jest.requireActual<object>("./fake-secure-store"));

beforeEach(() => {
  secureStore.items.clear();
  secureStore.isShut = false;
});

test("two sign-outs with no signal keep both keys, oldest first", async () => {
  await keepEndKey("first");
  await endLater();
  await keepEndKey("second");
  await endLater();
  expect(await readKeysToEnd()).toEqual(["first", "second"]);
});

test("the key in use is not on the list", async () => {
  await keepEndKey("mine");
  await keepEndKey("mine");
  expect(await readKeysToEnd()).toEqual([]);
});

test("a sign-in that was replaced without signing out goes on the list", async () => {
  await keepEndKey("old");
  await keepEndKey("new");
  expect(await readKeysToEnd()).toEqual(["old"]);
});

test("only the answered key is removed, even when a sign-out lands at the same moment", async () => {
  await keepEndKey("first");
  await endLater();
  await keepEndKey("second");
  await Promise.all([removeKeyToEnd("first"), endLater()]);
  expect(await readKeysToEnd()).toEqual(["second"]);
});

test("a key from an older app never takes the place of a newer one, or comes back", async () => {
  await keepEndKey("new");
  await moveEndKeyHere("old");
  await endLater();
  await moveEndKeyHere("new");
  await endLater();
  expect(await readKeysToEnd()).toEqual(["new"]);
});

test("signing out twice adds nothing", async () => {
  await keepEndKey("one");
  await endLater();
  await endLater();
  expect(await readKeysToEnd()).toEqual(["one"]);
});

test("a shut store is a failure, and loses nothing", async () => {
  await keepEndKey("one");
  await endLater();
  secureStore.isShut = true;
  await expect(readKeysToEnd()).rejects.toThrow("Shut");
  await expect(endLater()).rejects.toThrow("Shut");
  secureStore.isShut = false;
  expect(await readKeysToEnd()).toEqual(["one"]);
});

test("a damaged record can still take new keys", async () => {
  secureStore.items.set("end-keys", "{");
  await keepEndKey("new");
  await endLater();
  expect(await readKeysToEnd()).toEqual(["new"]);
});

test("a key never moves to another phone", async () => {
  await keepEndKey("one");
  expect(setItemAsync).toHaveBeenLastCalledWith(expect.any(String), expect.any(String), {
    keychainAccessible: AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  });
});
