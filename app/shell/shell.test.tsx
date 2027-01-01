import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { AccessibilityInfo, Animated } from "react-native";

import App from "../App";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock("expo-constants", () => ({
  __esModule: true,
  default: { expoConfig: { extra: { site: "test", commit: "local" } } },
}));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);
jest.mock("expo-secure-store", () => jest.requireActual<object>("../store/fake-secure-store"));
jest.mock("../outbox/while-closed", () => ({ wakeWhileWaiting: () => jest.fn() }));
jest.mock("expo-network", () => ({ addNetworkStateListener: () => ({ remove: jest.fn() }) }));
jest.mock("expo-crypto", () => jest.requireActual<object>("../store/fake-crypto"));
jest.mock("expo-sqlite", () => jest.requireActual<object>("../store/fake-sqlite"));
jest.mock("expo-file-system", () => jest.requireActual<object>("../store/fake-files"));

// Someone is signed in, and there is no signal.
const mockSaved = {
  session: { accountId: "5f0c2f3e-7f0b-4a55-9d55-0f6b0c1d2e3f", sessionToken: "rowan-token" },
  account: {
    accountId: "5f0c2f3e-7f0b-4a55-9d55-0f6b0c1d2e3f",
    firstName: "Rowan",
    town: "Afton",
    findsWork: true,
    postsQuests: false,
    isIdVerified: false,
  },
};
jest.mock("../session/phone-store", () => ({
  readSaved: () => Promise.resolve(mockSaved),
  writeSaved: () => Promise.resolve(),
}));

const homeTitle = "Good morning, Rowan";

beforeEach(() => {
  jest.useFakeTimers({ now: new Date(2027, 0, 14, 9, 30) });
  jest.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Network request failed"));
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

async function openApp({ reduceMotion = false } = {}) {
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(reduceMotion);
  await render(<App />);
  await act(async () => {
    await jest.advanceTimersByTimeAsync(1000);
  });
}

test("opens on Home, with the four tabs in the design's order", async () => {
  await openApp();
  expect(screen.getByRole("header", { name: homeTitle })).toBeVisible();
  expect(screen.getAllByRole("tab").map((tab) => tab.props.accessibilityLabel as string)).toEqual([
    "Home",
    "Map",
    "Quests",
    "Profile",
  ]);
  expect(screen.getByRole("tab", { name: "Home" })).toBeSelected();
});

test.each([
  ["Map", "Map"],
  ["Quests", "Your quests"],
  ["Profile", "Profile"],
])("tapping %s opens it and marks it", async (name, title) => {
  await openApp();
  await fireEvent.press(screen.getByRole("tab", { name }));
  expect(screen.getByRole("header", { name: title })).toBeVisible();
  expect(screen.getByRole("tab", { name })).toBeSelected();
  expect(screen.getByRole("tab", { name: "Home" })).not.toBeSelected();
});

test("Home's next step opens the map", async () => {
  await openApp();
  await fireEvent.press(screen.getByRole("button", { name: /Find your first job/ }));
  expect(screen.getByRole("tab", { name: "Map" })).toBeSelected();
});

test("Post a quest opens the form over the tabs, and Close comes back", async () => {
  await openApp();
  await fireEvent.press(screen.getByRole("button", { name: /^Post a quest/ }));
  await act(async () => {
    await jest.advanceTimersByTimeAsync(1000);
  });
  expect(screen.getByLabelText("Step 1 of 3, Details")).toBeVisible();
  await fireEvent.press(screen.getByRole("button", { name: "Close" }));
  await act(async () => {
    await jest.advanceTimersByTimeAsync(1000);
  });
  expect(screen.queryByLabelText("Step 1 of 3, Details")).toBeNull();
  expect(screen.getByRole("header", { name: homeTitle })).toBeVisible();
});

test("Verify your ID opens over the tabs", async () => {
  const name = "Verify your ID";
  await openApp();
  await fireEvent.press(screen.getByRole("button", { name: new RegExp(`^${name}`) }));
  await act(async () => {
    await jest.advanceTimersByTimeAsync(1000);
  });
  expect(screen.getByText("Coming soon.")).toBeVisible();
});

test("tapping the tab a person is already on keeps them there", async () => {
  await openApp();
  await fireEvent.press(screen.getByRole("tab", { name: "Home" }));
  expect(screen.getByRole("header", { name: homeTitle })).toBeVisible();
});

test("Reduce Motion moves the sun without a spring", async () => {
  await openApp({ reduceMotion: true });
  const spring = jest.spyOn(Animated, "spring");
  await fireEvent.press(screen.getByRole("tab", { name: "Profile" }));
  expect(spring).not.toHaveBeenCalled();
});

test("nothing springs before the phone has said whether Reduce Motion is on", async () => {
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockReturnValue(new Promise(() => {}));
  const spring = jest.spyOn(Animated, "spring");
  await render(<App />);
  await fireEvent.press(screen.getByRole("tab", { name: "Profile" }));
  expect(screen.getByRole("header", { name: "Profile" })).toBeVisible();
  expect(spring).not.toHaveBeenCalled();
});

test("without Reduce Motion the sun springs to the new tab", async () => {
  await openApp();
  const spring = jest.spyOn(Animated, "spring");
  await fireEvent.press(screen.getByRole("tab", { name: "Profile" }));
  expect(spring).toHaveBeenCalled();
});

test("the test app says at the bottom of Profile which build it is", async () => {
  await openApp();
  expect(screen.queryByText(/^App /)).toBeNull();
  await fireEvent.press(screen.getByRole("tab", { name: "Profile" }));
  expect(screen.getByText("App local · No test site yet")).toBeVisible();
});
