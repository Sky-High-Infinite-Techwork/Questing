// The phone run's own check runs each time the app opens, before the app itself. So it must leave the
// sign-in of whoever uses the app as it was.
import * as mockCrypto from "../store/fake-crypto";
import * as mockFiles from "../store/fake-files";
import * as mockSecureStore from "../store/fake-secure-store";
import * as mockSqlite from "../store/fake-sqlite";

jest.mock("expo-constants", () => ({
  expoConfig: { extra: { serverUrl: "https://questing.test", commit: "abc1234" } },
}));
// One phone for the whole test, however often the app opens.
jest.mock("expo-crypto", () => mockCrypto);
jest.mock("expo-file-system", () => mockFiles);
jest.mock("expo-secure-store", () => mockSecureStore);
jest.mock("expo-sqlite", () => mockSqlite);

const { items } = mockSecureStore.secureStore;
const accountId = "00000000-0000-4000-8000-000000000002";

const signIn = (endKeys: { current: string | null; toEnd: string[] }) => {
  items.set(
    "session",
    JSON.stringify({ session: { accountId, sessionToken: "t".repeat(43) }, account: null }),
  );
  items.set("end-keys", JSON.stringify(endKeys));
};

/** Opens the app once more, and gives what its check told the run. */
async function openApp(): Promise<string | undefined> {
  const asked = jest.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null));
  asked.mockClear();
  await jest.isolateModulesAsync(async () => {
    await jest.requireActual<{ storeWasChecked: Promise<unknown> }>("./store-check")
      .storeWasChecked;
  });
  return asked.mock.calls.map(([url]) => decodeURIComponent(url as string)).join();
}

beforeEach(() => {
  // The stand-in database isn't encrypted. Only the simulated phones can prove that part.
  jest.spyOn(mockFiles.File.prototype, "bytes").mockResolvedValue(new Uint8Array());
});

afterEach(() => {
  jest.restoreAllMocks();
  items.clear();
});

test("it checks the end keys while nobody is signed in, and keeps those still waiting", async () => {
  const waiting = { current: null, toEnd: ["pat's key"] };
  items.set("end-keys", JSON.stringify(waiting));
  expect(await openApp()).toBe("https://questing.test/journey/store/new");
  expect(mockSecureStore.setItemAsync).toHaveBeenCalledWith(
    "end-keys",
    JSON.stringify({ current: null, toEnd: ["pat's key", "made up"] }),
    expect.anything(),
  );
  expect(JSON.parse(items.get("end-keys") ?? "")).toEqual(waiting);
});

test("it never signs out the person who is signed in", async () => {
  await openApp();
  const mine = { current: "sam's key", toEnd: ["pat's key"] };
  signIn(mine);
  const session = items.get("session");
  expect(await openApp()).toBe("https://questing.test/journey/store/kept");
  expect(JSON.parse(items.get("end-keys") ?? "")).toEqual(mine);
  expect(items.get("session")).toBe(session);
});
