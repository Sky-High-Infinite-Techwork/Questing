// The whole way in, from the first open to Home, against a small stand-in for the server.
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import Constants from "expo-constants";
import { AccessibilityInfo } from "react-native";

import App from "../App";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock("expo-constants", () => ({
  __esModule: true,
  default: { expoConfig: { extra: {} } },
}));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);
jest.mock("../permissions/ask-phone", () => ({
  askForLocation: () => Promise.resolve(true),
  askForNotifications: () => Promise.resolve(false),
}));
jest.mock("../outbox/while-closed", () => ({ wakeWhileWaiting: () => jest.fn() }));
jest.mock("expo-network", () => ({ addNetworkStateListener: () => ({ remove: jest.fn() }) }));
jest.mock("expo-crypto", () => jest.requireActual<object>("../store/fake-crypto"));
jest.mock("expo-sqlite", () => jest.requireActual<object>("../store/fake-sqlite"));
jest.mock("expo-file-system", () => jest.requireActual<object>("../store/fake-files"));

/** The kept sign-in. What else the phone's secure store holds is always there. */
const mockStore = { text: null as string | null, isShut: false, isFull: false };
const mockOthers = new Map<string, string>();
jest.mock("expo-secure-store", () => ({
  getItemAsync: (key: string) => {
    if (key !== "session") return Promise.resolve(mockOthers.get(key) ?? null);
    return mockStore.isShut ? Promise.reject(new Error("Locked")) : Promise.resolve(mockStore.text);
  },
  setItemAsync: (key: string, text: string) => {
    if (key !== "session") mockOthers.set(key, text);
    else if (mockStore.isFull) return Promise.reject(new Error("Full"));
    else mockStore.text = text;
    return Promise.resolve();
  },
  deleteItemAsync: () => {
    if (mockStore.isShut) return Promise.reject(new Error("Locked"));
    mockStore.text = null;
    return Promise.resolve();
  },
}));

const accountId = "5f0c2f3e-7f0b-4a55-9d55-0f6b0c1d2e3f";
const token = "rowan-token";
const failure = (code: string) => ({ ok: false, code, message: `The server says ${code}.` });
const server = {
  /** What the next load answers instead of the account. */
  trouble: null as "no signal" | "server_error" | "not_signed_in" | null,
  /** The server wants a newer app, whatever it is asked. */
  isNewer: false,
  town: null as string | null,
  /** Every action it got, with the token it came with. */
  got: [] as { name: string; token: string | null }[],
};

function answer(name: string, input: Record<string, unknown>): unknown {
  if (server.isNewer) return failure("update_needed");
  switch (name) {
    case "requestSignUpCode":
    case "requestLogInCode":
      return { ok: true, data: { expiresAt: "2027-01-14T19:00:00Z" } };
    case "signUp":
    case "logIn":
      return { ok: true, data: { accountId, sessionToken: token } };
    case "finishOnboarding":
      server.town = input.town as string;
      return { ok: true, data: { accountId } };
    default:
      if (server.trouble !== null) return failure(server.trouble);
      return {
        ok: true,
        data: {
          accountId,
          firstName: "Rowan",
          town: server.town,
          findsWork: false,
          postsQuests: true,
          isIdVerified: false,
        },
      };
  }
}

beforeEach(() => {
  jest.useFakeTimers({ now: new Date(2027, 0, 14, 9, 30) });
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(true);
  Object.assign(mockStore, { text: null, isShut: false, isFull: false });
  Object.assign(server, { trouble: null, isNewer: false, town: null, got: [] });
  jest.spyOn(globalThis, "fetch").mockImplementation((url, sent) => {
    const name = (url as string).split("/actions/")[1] ?? "";
    const bearer = (sent?.headers as Record<string, string>).Authorization;
    server.got.push({ name, token: bearer?.replace("Bearer ", "") ?? null });
    if (server.trouble === "no signal") return Promise.reject(new TypeError("No signal"));
    const reply = answer(name, JSON.parse(sent?.body as string) as Record<string, unknown>);
    return Promise.resolve({ text: () => Promise.resolve(JSON.stringify(reply)) } as Response);
  });
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

const settle = () => act(() => jest.advanceTimersByTimeAsync(1000));
const tap = async (name: string) => {
  await fireEvent.press(screen.getByRole("button", { name }));
  await settle();
};
const type = async (label: string, words: string) => {
  await fireEvent.changeText(screen.getByLabelText(label), words);
  await settle();
};
const title = (name: string) => screen.getByRole("header", { name });

async function openApp() {
  const app = await render(<App />);
  await settle();
  return app;
}

async function signUp() {
  await tap("Get started");
  await type("First name", "Rowan");
  await type("Last name", "Ellis");
  await type("Mobile number", "3075550148");
  await tap("Continue");
  await type("6-digit code", "482913");
}

async function logIn() {
  await tap("I already have an account");
  await type("Mobile number", "3075550148");
  await tap("Continue");
  await type("6-digit code", "482913");
}

async function answerOnboarding() {
  await fireEvent.press(screen.getByRole("radio", { name: "Afton" }));
  await tap("Continue");
  await fireEvent.press(screen.getByRole("checkbox", { name: /Post quests/ }));
  await tap("Continue");
  await tap("Skip for now");
  for (const promise of screen.getAllByRole("checkbox")) await fireEvent.press(promise);
  await tap("Continue");
  await fireEvent.press(screen.getByRole("radio", { name: "Allow, Location" }));
  await settle();
  await fireEvent.press(screen.getByRole("radio", { name: "Not now, Notifications" }));
  await settle();
  await tap("Continue");
}

test("a new person signs up, answers onboarding, and lands on Home", async () => {
  await openApp();
  await signUp();
  expect(title("Where do you live?")).toBeVisible();
  await answerOnboarding();
  expect(title("You’re all set, Rowan")).toBeVisible();
  await tap("Start exploring");
  expect(title("Good morning, Rowan")).toBeVisible();
  expect(screen.getByRole("tab", { name: "Home" })).toBeSelected();
  const sent = new Map(server.got.map((action) => [action.name, action.token]));
  expect(sent.get("signUp")).toBeNull();
  expect(sent.get("finishOnboarding")).toBe(token);
});

test("next time the app opens on Home, even with no signal", async () => {
  server.town = "Afton";
  const first = await openApp();
  await logIn();
  expect(title("Good morning, Rowan")).toBeVisible();
  await first.unmount();
  server.trouble = "no signal";
  await openApp();
  expect(title("Good morning, Rowan")).toBeVisible();
  expect(screen.getByText(/Saved on this phone/)).toBeVisible();
});

test("closing the app on All set still opens Home next time", async () => {
  const first = await openApp();
  await signUp();
  await answerOnboarding();
  await first.unmount();
  server.trouble = "no signal";
  await openApp();
  expect(title("Good morning, Rowan")).toBeVisible();
});

test("closing the app halfway through onboarding opens it again where they live", async () => {
  const first = await openApp();
  await signUp();
  await first.unmount();
  await openApp();
  expect(title("Where do you live?")).toBeVisible();
});

test.each([
  ["no signal", "No signal"],
  ["server_error", "We couldn’t load your account"],
] as const)("%s with nothing saved never opens onboarding", async (trouble, words) => {
  server.town = "Afton";
  server.trouble = trouble;
  mockStore.text = JSON.stringify({ session: { accountId, sessionToken: token }, account: null });
  await openApp();
  expect(screen.getByText(words)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Log in again" })).toBeNull();
  server.trouble = null;
  await tap("Try again");
  expect(title("Good morning, Rowan")).toBeVisible();
});

test("a sign-in the server ended opens the welcome, says so, and is forgotten", async () => {
  server.town = "Afton";
  const first = await openApp();
  await logIn();
  await first.unmount();
  server.trouble = "not_signed_in";
  await openApp();
  expect(screen.getByRole("alert")).toHaveTextContent(/Your sign-in ended/);
  expect(mockStore.text).toBeNull();
  server.trouble = null;
  await logIn();
  expect(title("Good morning, Rowan")).toBeVisible();
});

const updateWords = /^Update Questing to keep going\./;

test.each(["Get started", "I already have an account"])(
  "an app too old for the server says to update, from %s",
  async (way) => {
    server.isNewer = true;
    await openApp();
    await tap(way);
    if (way === "Get started") {
      await type("First name", "Rowan");
      await type("Last name", "Ellis");
    }
    await type("Mobile number", "3075550148");
    await tap("Continue");
    expect(screen.getByRole("header", { name: updateWords })).toBeVisible();
    expect(screen.getByRole("button", { name: "Call 911" })).toBeVisible();
    expect(screen.queryByLabelText("Mobile number")).toBeNull();
  },
);

test("an app too old to load the account says to update, and the newer one opens Home", async () => {
  server.town = "Afton";
  server.isNewer = true;
  mockStore.text = JSON.stringify({ session: { accountId, sessionToken: token }, account: null });
  const old = await openApp();
  expect(screen.getByRole("header", { name: updateWords })).toBeVisible();
  expect(screen.queryByText("We couldn’t load your account")).toBeNull();
  await old.unmount();
  server.isNewer = false;
  await openApp();
  expect(title("Good morning, Rowan")).toBeVisible();
});

test("an app too old to finish onboarding says to update, and keeps the sign-in", async () => {
  await openApp();
  await signUp();
  server.isNewer = true;
  await answerOnboarding();
  expect(screen.getByRole("header", { name: updateWords })).toBeVisible();
  expect(mockStore.text).toContain(token);
});

test("a phone that can't open its store says so, and never looks signed out", async () => {
  server.town = "Afton";
  const first = await openApp();
  await logIn();
  await first.unmount();
  mockStore.isShut = true;
  await openApp();
  expect(screen.getByText("We couldn’t open your sign-in")).toBeVisible();
  mockStore.isShut = false;
  await tap("Try again");
  expect(title("Good morning, Rowan")).toBeVisible();
});

test("someone can log in again only once the phone has forgotten the last sign-in", async () => {
  mockStore.isShut = true;
  await openApp();
  await tap("Log in again");
  const words = /^We couldn’t close the last sign-in.*Try again before anyone logs in\.$/;
  expect(screen.getByRole("alert")).toHaveTextContent(words);
  expect(screen.queryByRole("button", { name: "Log in again" })).toBeNull();
  await tap("Try again");
  expect(screen.getByRole("alert")).toHaveTextContent(words);
  mockStore.isShut = false;
  await tap("Try again");
  expect(screen.getByRole("button", { name: "Get started" })).toBeVisible();
  expect(screen.queryByRole("alert")).toBeNull();
});

test("a sign-in the phone can't save opens nothing until it can", async () => {
  server.town = "Afton";
  mockStore.isFull = true;
  const first = await openApp();
  await logIn();
  const words = /^We couldn’t save your sign-in.*Try again in a moment\.$/;
  expect(screen.getByRole("alert")).toHaveTextContent(words);
  await tap("Try again");
  expect(screen.getByRole("alert")).toHaveTextContent(words);
  mockStore.isFull = false;
  await tap("Try again");
  expect(title("Good morning, Rowan")).toBeVisible();
  await first.unmount();
});

test.each([
  ["test", 1],
  ["live", 0],
])("on the welcome, the %s app shows %i lines about its build", async (site, lines) => {
  jest.replaceProperty(Constants, "expoConfig", {
    name: "Questing",
    slug: "questing",
    extra: { site, commit: "local" },
  });
  await openApp();
  expect(screen.getByRole("button", { name: "Get started" })).toBeVisible();
  expect(screen.queryAllByText("App local · No test site yet")).toHaveLength(lines);
});
