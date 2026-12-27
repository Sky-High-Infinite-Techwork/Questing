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

beforeEach(() => {
  jest.useFakeTimers();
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
  expect(screen.getByRole("header", { name: "Home" })).toBeVisible();
  expect(screen.getAllByRole("tab").map((tab) => tab.props.accessibilityLabel as string)).toEqual([
    "Home",
    "Map",
    "Quests",
    "Profile",
  ]);
  expect(screen.getByRole("tab", { name: "Home" })).toBeSelected();
});

test.each(["Map", "Quests", "Profile"])("tapping %s opens it and marks it", async (name) => {
  await openApp();
  await fireEvent.press(screen.getByRole("tab", { name }));
  expect(screen.getByRole("header", { name })).toBeVisible();
  expect(screen.getByRole("tab", { name })).toBeSelected();
  expect(screen.getByRole("tab", { name: "Home" })).not.toBeSelected();
});

test("tapping the tab a person is already on keeps them there", async () => {
  await openApp();
  await fireEvent.press(screen.getByRole("tab", { name: "Home" }));
  expect(screen.getByRole("header", { name: "Home" })).toBeVisible();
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
