import { act, fireEvent, screen } from "@testing-library/react-native";
import { useState } from "react";
import { AccessibilityInfo, Animated } from "react-native";

import { Button } from "./button";
import { Sheet } from "./sheet";
import { show } from "./testing";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(true);
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

const wait = (time: number) =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(time);
  });

function Screen({ stays = false }: { stays?: boolean }) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <Button
        label="Open"
        onPress={() => {
          setIsOpen(true);
        }}
      />
      <Sheet
        isOpen={isOpen}
        onClose={() => {
          setIsOpen(stays);
        }}
        title="Sign out?"
        about="Your quests stay safe."
      >
        <Button label="Sign out" onPress={() => undefined} />
      </Sheet>
    </>
  );
}

async function open(stays = false) {
  await show(<Screen stays={stays} />);
  await wait(10);
  expect(screen.queryByText("Sign out?")).toBeNull();
  await fireEvent.press(screen.getByRole("button", { name: "Open" }));
  await call("onLayout", { nativeEvent: { layout: { height: 300 } } });
  await wait(1000);
  expect(screen.getByRole("header", { name: "Sign out?" })).toBeVisible();
}

/** Calls what the phone itself would call, on the sheet or on what holds it. */
function call(name: string, event?: object) {
  let part: ReturnType<typeof screen.getByTestId> | null = screen.getByTestId("sheet");
  while (part && !part.props[name]) part = part.parent;
  return act(async () => {
    (part?.props[name] as (event?: object) => void)(event);
    await Promise.resolve();
  });
}

const waysOut: [string, () => Promise<unknown>][] = [
  ["the Close button", () => fireEvent.press(screen.getByRole("button", { name: "Close" }))],
  [
    "a tap outside",
    () => fireEvent.press(screen.getByTestId("outside the sheet", { includeHiddenElements: true })),
  ],
  ["Android's back button", () => call("onRequestClose")],
  ["a screen reader's way back", () => call("onAccessibilityEscape")],
];

test.each(waysOut)("%s closes it, and it can open again", async (_, leave) => {
  await open();
  await leave();
  await wait(1000);
  expect(screen.queryByText("Sign out?")).toBeNull();
  await fireEvent.press(screen.getByRole("button", { name: "Open" }));
  expect(screen.getByText("Sign out?")).toBeVisible();
});

test("the screen can keep it open", async () => {
  await open(true);
  await fireEvent.press(screen.getByRole("button", { name: "Close" }));
  await wait(1000);
  expect(screen.getByText("Sign out?")).toBeVisible();
});

test.each([
  ["slides away", false, 280],
  ["is gone at once with Reduce Motion on", true, 0],
])("it %s", async (_, reduceMotion, duration) => {
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(reduceMotion);
  const spring = jest.spyOn(Animated, "spring");
  const timing = jest.spyOn(Animated, "timing");
  await open();
  // The button springs under a finger too, so only the sheet's own way up counts.
  const rises = spring.mock.calls.filter(([, { toValue }]) => toValue === 0);
  expect(rises).toHaveLength(reduceMotion ? 0 : 1);
  timing.mockClear();
  await fireEvent.press(screen.getByRole("button", { name: "Close" }));
  expect(timing).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ toValue: 300, duration }),
  );
});
