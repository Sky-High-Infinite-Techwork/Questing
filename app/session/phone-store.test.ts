import * as SecureStore from "expo-secure-store";

import { endLater, readKeysToEnd } from "../store/end-keys";
import { readSaved, writeSaved } from "./phone-store";

const mockItems = new Map<string, string>();
jest.mock("expo-secure-store", () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 1,
  getItemAsync: jest.fn((key: string) => Promise.resolve(mockItems.get(key) ?? null)),
  setItemAsync: jest.fn((key: string, value: string) => {
    mockItems.set(key, value);
    return Promise.resolve();
  }),
  deleteItemAsync: jest.fn((key: string) => {
    mockItems.delete(key);
    return Promise.resolve();
  }),
}));

const session = { accountId: "0b4a2f0e-7d0f-4d5e-9d0c-3f6f5f0a1b2c", sessionToken: "secret" };
const account = {
  accountId: session.accountId,
  firstName: "Rowan",
  town: "Afton",
  findsWork: true,
  postsQuests: false,
  isIdVerified: false,
};

beforeEach(() => {
  mockItems.clear();
});

test("gives back the sign-in and the account it was given", async () => {
  expect(await readSaved()).toBeNull();
  await writeSaved({ session, account: null });
  expect(await readSaved()).toEqual({ session, account: null });
  await writeSaved({ session, account });
  expect(await readSaved()).toEqual({ session, account });
});

test("someone who signs out leaves a note in place of their sign-in", async () => {
  await writeSaved({ session, account });
  await writeSaved({ leaving: session.accountId });
  expect(await readSaved()).toEqual({ leaving: session.accountId });
  expect([...mockItems.values()].join()).not.toContain(session.sessionToken);
});

test("a damaged note of signing out means no one is signed in", async () => {
  for (const leaving of ["", "../people", "x", 7]) {
    mockItems.set("session", JSON.stringify({ leaving }));
    expect(await readSaved()).toBeNull();
  }
});

test("a sign-in an older app kept moves its end key to the others, however often it is read", async () => {
  mockItems.set("session", JSON.stringify({ session: { ...session, endKey: "old" }, account }));
  expect(await readSaved()).toEqual({ session, account });
  expect(await readSaved()).toEqual({ session, account });
  expect(await readKeysToEnd()).toEqual([]);
  await endLater();
  expect(await readKeysToEnd()).toEqual(["old"]);
});

test("the sign-in never moves to another phone", async () => {
  await writeSaved({ session, account });
  expect(SecureStore.setItemAsync).toHaveBeenCalledWith(expect.any(String), expect.any(String), {
    keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  });
});

test("forgetting the person leaves nothing behind", async () => {
  await writeSaved({ session, account });
  await writeSaved(null);
  expect(await readSaved()).toBeNull();
  expect(mockItems.size).toBe(0);
});

test("a damaged record means no one is signed in", async () => {
  await writeSaved({ session, account });
  const [key = ""] = mockItems.keys();
  for (const text of ["", "{", "null", "7", "{}", '{"session":{"accountId":"x"}}']) {
    mockItems.set(key, text);
    expect(await readSaved()).toBeNull();
  }
});

test("an account that no longer fits is dropped, and the person stays signed in", async () => {
  await writeSaved({ session, account });
  const [key = ""] = mockItems.keys();
  mockItems.set(key, JSON.stringify({ session, account: { firstName: "Rowan" } }));
  expect(await readSaved()).toEqual({ session, account: null });
});

test("a store that cannot be opened is a failure, not a signed-out phone", async () => {
  jest.mocked(SecureStore.getItemAsync).mockRejectedValueOnce(new Error("Locked"));
  await expect(readSaved()).rejects.toThrow("Locked");
});
