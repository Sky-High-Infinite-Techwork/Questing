import { endLater, keepEndKey, readKeysToEnd } from "../store/end-keys";
import { secureStore } from "../store/fake-secure-store";
import { createOldEnding } from "./end-old";

jest.mock("expo-secure-store", () => jest.requireActual<object>("../store/fake-secure-store"));

const settle = () =>
  new Promise<void>((resolve) => {
    setImmediate(resolve);
  });

async function answerWith(code: string) {
  secureStore.items.clear();
  await keepEndKey("old-key");
  await endLater();
  const reply = { ok: false, code, message: "The server says so." };
  const asked = jest
    .spyOn(globalThis, "fetch")
    .mockImplementation(() => Promise.resolve(Response.json(reply)));
  createOldEnding("https://questing.test").tryNow();
  for (let turn = 0; turn < 20; turn += 1) await settle();
  expect(asked).toHaveBeenCalledTimes(1);
  return readKeysToEnd();
}

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] });
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test.each(["not_found", "bad_input", "not_signed_in"])(
  "a key the server will never take is dropped: %s",
  async (code) => {
    expect(await answerWith(code)).toEqual([]);
  },
);

test.each(["server_error", "update_needed", "too_many_tries"])(
  "a key waits while the server can't say: %s",
  async (code) => {
    expect(await answerWith(code)).toEqual(["old-key"]);
  },
);
