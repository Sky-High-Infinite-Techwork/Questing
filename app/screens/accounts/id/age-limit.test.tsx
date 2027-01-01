// Both ID answers through the phone's real sign-in, local store and Welcome screen.
import { act, fireEvent, screen } from "@testing-library/react-native";
import { Directory, Paths } from "expo-file-system";
import { AccessibilityInfo, useColorScheme } from "react-native";

import { countUnsent } from "../../../outbox/things";
import { SignedIn } from "../../../session/joined/signed-in";
import { readSaved, writeSaved } from "../../../session/phone-store";
import { createSignIn } from "../../../session/sign-in";
import { SignInContext } from "../../../session/use-sign-in";
import { FrontDoor } from "../../../shell/front-door";
import { Shell } from "../../../shell/shell";
import { keepEndKey, readKeysToEnd } from "../../../store/end-keys";
import {
  deleteItemAsync,
  getItemAsync,
  secureStore,
  setItemAsync,
} from "../../../store/fake-secure-store";
import { createPeopleStore } from "../../../store/people-store";
import { Button } from "../../../ui/button";
import { show } from "../../../ui/testing";
import { IdAgeLimit, useIdCheck } from "./age-limit";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);
jest.mock("../../../permissions/ask-phone", () => ({
  askForLocation: jest.fn(),
  askForNotifications: jest.fn(),
}));
jest.mock("../../../outbox/while-closed", () => ({ wakeWhileWaiting: () => jest.fn() }));
jest.mock("react-native/Libraries/Utilities/useColorScheme", () => ({
  default: jest.fn(() => "light"),
}));
jest.mock("expo-network", () => ({ addNetworkStateListener: () => ({ remove: jest.fn() }) }));
jest.mock("expo-secure-store", () =>
  jest.requireActual<object>("../../../store/fake-secure-store"),
);
jest.mock("expo-sqlite", () => jest.requireActual<object>("../../../store/fake-sqlite"));
jest.mock("expo-crypto", () => jest.requireActual<object>("../../../store/fake-crypto"));
jest.mock("expo-file-system", () => jest.requireActual<object>("../../../store/fake-files"));

const serverUrl = "https://questing.test";
const rowan = { accountId: "5f0c2f3e-7f0b-4a55-9d55-0f6b0c1d2e3f", firstName: "Rowan" };
const wren = { accountId: "0b4a2f0e-7d0f-4d5e-9d0c-3f6f5f0a1b2c", firstName: "Wren" };
const account = { town: "Afton", findsWork: true, postsQuests: false, isIdVerified: false };
const folder = new Directory(Paths.document, "people", rowan.accountId);
const support = jest.fn();
const rejection = { ok: false, code: "under_18", message: "Age limit" };
const title = "Questing is for adults, 18 and older.";
const button = (name: string) => screen.getByRole("button", { name });
const tap = (name: string) => fireEvent.press(button(name));
const settle = () => act(() => jest.advanceTimersByTimeAsync(1000));

type Check = "startIdCheck" | "finishIdCheck";

// Test controls stand in for the unconnected ID page and the return from the provider.
function CheckButtons() {
  const start = useIdCheck("startIdCheck");
  const finish = useIdCheck("finishIdCheck");
  return (
    <>
      <Button label="Start" onPress={() => void start.run({})} />
      <Button label="Finish" onPress={() => void finish.run({})} />
    </>
  );
}

async function open() {
  const people = createPeopleStore(countUnsent);
  const wipe = jest.fn(people.wipe);
  const signIn = createSignIn({
    serverUrl,
    wipe,
    onKnown: (id) => void people.tidy(id),
    onSignedOut: jest.fn(),
  });
  await show(
    <SignInContext value={signIn}>
      <IdAgeLimit onSupport={support}>
        <FrontDoor
          home={
            <SignedIn people={people} serverUrl={serverUrl}>
              <Shell />
              <CheckButtons />
            </SignedIn>
          }
        />
      </IdAgeLimit>
    </SignInContext>,
  );
  await settle();
  return { signIn, wipe };
}

async function save(person: typeof rowan) {
  await writeSaved({
    session: { accountId: person.accountId, sessionToken: person.firstName },
    account: { ...account, ...person },
  });
}

beforeEach(async () => {
  jest.useFakeTimers({ now: new Date(2027, 0, 14, 9, 30) });
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(true);
  jest.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Offline"));
  support.mockClear();
  secureStore.items.clear();
  secureStore.isShut = false;
  const all = new Directory(Paths.document, "people");
  if (all.exists) all.delete();
  await keepEndKey("first phone");
  await save(rowan);
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

function reply(action: Check, answer: unknown) {
  const send = jest.fn((url: RequestInfo) => {
    if (typeof url !== "string" || !url.endsWith("/" + action))
      return Promise.reject(new TypeError("Offline"));
    return Promise.resolve(Response.json(answer));
  });
  jest.spyOn(globalThis, "fetch").mockImplementation(send);
  return send;
}

test.each(["startIdCheck", "finishIdCheck"] as const)(
  "%s rejection clears the phone before Welcome",
  async (action) => {
    jest.mocked(useColorScheme).mockReturnValue(action === "startIdCheck" ? "light" : "dark");
    await open();
    expect(folder.exists).toBe(true);
    await tap("Verify your ID");
    await settle();
    expect(screen.getByText("Coming soon.")).toBeVisible();
    const send = reply(action, rejection);
    await tap(action === "startIdCheck" ? "Start" : "Finish");
    await settle();
    expect(send).toHaveBeenCalledTimes(1);
    expect(screen.getByText(title)).toBeVisible();
    expect(screen.queryByText(/Rowan/)).toBeNull();
    expect(await readSaved()).toBeNull();
    expect(await readKeysToEnd()).toEqual(["first phone"]);
    expect(folder.exists).toBe(false);
    if (action === "startIdCheck") await tap("Back to welcome");
    else {
      await tap("Contact support");
      expect(support).toHaveBeenCalledTimes(1);
    }
    await settle();
    expect(button("Get started")).toBeVisible();
    await screen.unmount();
    send.mockClear();
    await open();
    expect(button("Get started")).toBeVisible();
    expect(send).not.toHaveBeenCalled();
  },
);

test.each(["note", "end key", "wipe", "final delete"])(
  "a failed %s blocks access until retry",
  async (failure) => {
    const { wipe } = await open();
    reply("finishIdCheck", rejection);
    const full = new Error("Full");
    if (failure === "note") setItemAsync.mockRejectedValueOnce(full);
    if (failure === "end key") getItemAsync.mockRejectedValueOnce(full);
    if (failure === "wipe") wipe.mockRejectedValueOnce(full);
    if (failure === "final delete") deleteItemAsync.mockRejectedValueOnce(full);
    await tap("Finish");
    await settle();
    expect(screen.queryByText(/Rowan/)).toBeNull();
    expect(screen.queryByText("Back to welcome")).toBeNull();
    expect(screen.queryByText("Get started")).toBeNull();
    await tap("Try again");
    await settle();
    expect(button("Back to welcome")).toBeVisible();
    expect(folder.exists).toBe(false);
    expect(await readSaved()).toBeNull();
  },
);

test.each(["working", "read failure", "shut"])(
  "offline restart with the store %s isolates the next account after an interrupted wipe",
  async (store) => {
    const { wipe } = await open();
    wipe.mockImplementationOnce(() => new Promise<void>(() => {}));
    reply("startIdCheck", rejection);
    await tap("Start");
    await settle();
    expect(await readSaved()).toEqual({ leaving: rowan.accountId });
    expect(folder.exists).toBe(true);
    expect(screen.queryByText(/Rowan/)).toBeNull();
    expect(screen.queryByText("Back to welcome")).toBeNull();
    await screen.unmount();
    const offline = jest.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Offline"));
    offline.mockClear();
    if (store === "shut") secureStore.isShut = true;
    if (store === "read failure") {
      const error = new Error("Unreadable");
      getItemAsync.mockRejectedValueOnce(error).mockRejectedValueOnce(error);
    }
    await open();
    if (store !== "working") {
      await tap("Log in again");
      await settle();
      if (store === "shut") {
        secureStore.isShut = false;
        await tap("Try again");
        await settle();
      }
    }
    expect(button("Get started")).toBeVisible();
    expect(offline).not.toHaveBeenCalled();
    expect(await readSaved()).toBeNull();
    // With a failed read the shared recovery path owns the wipe (#779, Probe 8289338702).
    // Verify isolation in every case, including when its folder is still on the phone.
    if (store === "working") expect(folder.exists).toBe(false);
    await screen.unmount();
    await save(wren);
    await open();
    expect(screen.getByText(/Good morning, Wren/)).toBeVisible();
    expect(screen.queryByText(/Rowan/)).toBeNull();
    expect(screen.queryByText(title)).toBeNull();
  },
);

test("another person's late rejection cannot clear the new sign-in", async () => {
  const { signIn, wipe } = await open();
  const late = Promise.withResolvers<Response>();
  jest.spyOn(globalThis, "fetch").mockImplementationOnce(() => late.promise);
  await tap("Start");
  await act(() => {
    signIn.forget();
  });
  await settle();
  await save(wren);
  await act(() => signIn.open());
  await settle();
  late.resolve(Response.json(rejection));
  await settle();
  expect(screen.getByText(/Good morning, Wren/)).toBeVisible();
  expect(wipe).not.toHaveBeenCalled();
});

test.each([
  null,
  {},
  { ...rejection, message: "" },
  { ...rejection, ok: true },
  { ...rejection, code: null },
  { ...rejection, code: "still_checking" },
  { ok: true, data: { checkUrl: "https://example.test" } },
])("non-rejection %p keeps the session", async (answer) => {
  const { wipe } = await open();
  reply("startIdCheck", answer);
  await tap("Start");
  await settle();
  expect(screen.getByText(/Good morning, Rowan/)).toBeVisible();
  expect(wipe).not.toHaveBeenCalled();
});

test("two taps share one late answer and one wipe", async () => {
  const { wipe } = await open();
  const late = Promise.withResolvers<Response>();
  const send = jest.spyOn(globalThis, "fetch").mockImplementationOnce(() => late.promise);
  send.mockClear();
  await tap("Start");
  await tap("Start");
  expect(send).toHaveBeenCalledTimes(1);
  late.resolve(Response.json(rejection));
  await settle();
  expect(wipe).toHaveBeenCalledTimes(1);
  expect(button("Back to welcome")).toBeVisible();
});

test("a lost closure answer follows normal session expiry on the next request", async () => {
  await open();
  await tap("Start");
  await settle();
  expect(screen.getByText(/Good morning, Rowan/)).toBeVisible();
  reply("startIdCheck", { ...rejection, code: "not_signed_in" });
  await tap("Start");
  await settle();
  expect(button("Get started")).toBeVisible();
  expect(screen.queryByText(title)).toBeNull();
  expect(await readSaved()).toBeNull();
});
