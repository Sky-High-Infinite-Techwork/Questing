import { act, fireEvent, screen } from "@testing-library/react-native";
import { AccessibilityInfo } from "react-native";

import { Button } from "./button";
import { show } from "./testing";
import { ToastProvider, useToast } from "./toast";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);

const LONG = "No signal. Your quest is saved and will post when you’re back online.";

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(true);
  jest
    .spyOn(AccessibilityInfo, "getRecommendedTimeoutMillis")
    .mockImplementation((time) => Promise.resolve(time));
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

const wait = (time: number) =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(time);
  });

function Screen() {
  const toast = useToast();
  return (
    <>
      <Button
        label="Save"
        onPress={() => {
          toast("Profile saved");
        }}
      />
      <Button
        label="Post"
        onPress={() => {
          toast(LONG, "heads up");
        }}
      />
    </>
  );
}

async function open() {
  await show(
    <ToastProvider>
      <Screen />
    </ToastProvider>,
  );
  await wait(10);
}
const press = (name: string) => fireEvent.press(screen.getByRole("button", { name }));

test("it shows, is read out, and leaves by itself", async () => {
  const say = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockClear();
  await open();
  await press("Save");
  expect(screen.getByText("Profile saved")).toBeVisible();
  expect(say).toHaveBeenCalledWith("Profile saved");
  await wait(2700);
  expect(screen.getByText("Profile saved")).toBeVisible();
  await wait(400);
  expect(screen.queryByText("Profile saved")).toBeNull();
});

test("a long line stays longer", async () => {
  await open();
  await press("Post");
  await wait(4000);
  expect(screen.getByText(LONG)).toBeVisible();
  await wait(1000);
  expect(screen.queryByText(LONG)).toBeNull();
});

test("a new one takes the last one's place, with its own full time", async () => {
  const say = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockClear();
  await open();
  await press("Post");
  await wait(2000);
  await press("Save");
  expect(screen.queryByText(LONG)).toBeNull();
  await wait(2000);
  await press("Save");
  await wait(2700);
  expect(screen.getByText("Profile saved")).toBeVisible();
  // The same words twice are said twice.
  expect(say.mock.calls.flat()).toEqual([LONG, "Profile saved", "Profile saved"]);
});

test("a person who asked their phone for more time gets it", async () => {
  jest.spyOn(AccessibilityInfo, "getRecommendedTimeoutMillis").mockResolvedValue(10_000);
  await open();
  await press("Save");
  await wait(9900);
  expect(screen.getByText("Profile saved")).toBeVisible();
  await wait(300);
  expect(screen.queryByText("Profile saved")).toBeNull();
});
