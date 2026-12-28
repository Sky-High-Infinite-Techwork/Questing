import { act, render, screen } from "@testing-library/react-native";
import { AccessibilityInfo, Animated, StyleSheet, Text } from "react-native";

import { ThemeProvider } from "../theme/theme";
import { Arrive } from "./arrive";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

const later = (time: number) => act(() => jest.advanceTimersByTimeAsync(time));

/** Shows it once the phone has said if things may move. */
async function open(from: "side" | "below" | "small") {
  const view = await render(<ThemeProvider>{null}</ThemeProvider>);
  await later(10);
  await view.rerender(
    <ThemeProvider>
      <Arrive from={from}>
        <Text>Here</Text>
      </Arrive>
    </ThemeProvider>,
  );
}

const opacity = () =>
  (
    StyleSheet.flatten(screen.getByText("Here").parent?.props.style as object) as {
      opacity: number;
    }
  ).opacity;

test("with Reduce Motion on, it is there at once", async () => {
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(true);
  const timing = jest.spyOn(Animated, "timing");
  await open("side");
  expect(opacity()).toBe(1);
  await later(1000);
  expect(opacity()).toBe(1);
  expect(timing).not.toHaveBeenCalled();
});

test.each([
  ["side", 340],
  ["below", 360],
  ["small", 550],
] as const)("from %s, it takes %i thousandths of a second", async (from, time) => {
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(false);
  const timing = jest.spyOn(Animated, "timing");
  await open(from);
  expect(opacity()).toBe(0);
  await later(1000);
  const durations = timing.mock.calls.map(([, { duration = 0 }]) => duration);
  expect(durations.reduce((sum, duration) => sum + duration, 0)).toBe(time);
});
