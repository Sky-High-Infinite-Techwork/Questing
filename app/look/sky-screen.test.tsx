import { act, render, screen } from "@testing-library/react-native";
import type { ReactElement } from "react";
import {
  AccessibilityInfo,
  Animated,
  AppState,
  type RefreshControlProps,
  type StyleProp,
  StyleSheet,
  Text,
  useColorScheme,
  type ViewStyle,
} from "react-native";

import { ThemeProvider } from "../theme/theme";
import * as painter from "./paint";
import { SkyScreen } from "./sky-screen";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);
jest.mock("react-native/Libraries/Utilities/useColorScheme", () => ({
  __esModule: true,
  default: jest.fn(() => "light"),
}));

beforeEach(() => {
  jest.useFakeTimers({ now: new Date("2027-01-10T12:30:00-07:00") });
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

function Valley({
  weather = "clear",
  isPaused = false,
  refresh,
}: Partial<Parameters<typeof SkyScreen>[0]>) {
  return (
    <ThemeProvider>
      <SkyScreen
        weather={weather}
        title={<Text>Questing</Text>}
        heading={<Text>Good morning</Text>}
        endSpace={100}
        isPaused={isPaused}
        refresh={refresh}
      >
        <Text>Next step</Text>
      </SkyScreen>
    </ThemeProvider>
  );
}

async function open({
  reduceMotion = false,
  ...props
}: { reduceMotion?: boolean } & Partial<Parameters<typeof SkyScreen>[0]> = {}) {
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(reduceMotion);
  const loop = jest.spyOn(Animated, "loop");
  const { rerender } = await render(<Valley {...props} />);
  await act(async () => {
    await jest.advanceTimersByTimeAsync(10);
  });
  return { loop, rerender };
}

test("shows the bar, the words and what follows, and hides the picture from screen readers", async () => {
  await open();
  for (const words of ["Questing", "Good morning", "Next step"]) {
    expect(screen.getByText(words)).toBeVisible();
  }
  expect(screen.queryAllByRole("image")).toEqual([]);
});

test("the valley moves, unless Reduce Motion is on or the screen is out of sight", async () => {
  const flowers = () => screen.getByTestId("flowers", { includeHiddenElements: true });
  const upright = { transform: [{ skewX: "0deg" }] };

  expect((await open()).loop).toHaveBeenCalled();
  expect(flowers()).not.toHaveStyle(upright);
  jest.restoreAllMocks();
  expect((await open({ reduceMotion: true, weather: "rain" })).loop).not.toHaveBeenCalled();
  expect(flowers()).toHaveStyle(upright);
  jest.restoreAllMocks();
  expect((await open({ isPaused: true })).loop).not.toHaveBeenCalled();
  expect(flowers()).toHaveStyle(upright);
});

test("the light follows the clock each minute, and stops while out of sight", async () => {
  const paint = jest.spyOn(painter, "paint");
  // Without motion, or the test would step through every frame of the minute.
  const { rerender } = await open({ reduceMotion: true });
  const lastSunHeight = () => paint.mock.lastCall?.[0].sky.sunHeight;
  const atFirst = lastSunHeight();
  await act(() => jest.advanceTimersByTimeAsync(60_000));
  const aMinuteLater = lastSunHeight();
  expect(aMinuteLater).not.toBe(atFirst);

  await rerender(<Valley isPaused />);
  const calls = paint.mock.calls.length;
  await act(() => jest.advanceTimersByTimeAsync(600_000));
  expect(paint.mock.calls.length).toBe(calls);

  await rerender(<Valley />);
  expect(lastSunHeight()).not.toBe(aMinuteLater);
});

/** Where the sun or moon is drawn, in the 390 by 490 scene, and how strongly. */
function drawn(name: "sun" | "moon") {
  const { style } = screen.getByTestId(name, { includeHiddenElements: true }).props as {
    style: StyleProp<ViewStyle>;
  };
  const { transform, opacity } = StyleSheet.flatten(style) ?? {};
  const [{ translateX: x }, { translateY: y }] = transform as unknown as [
    { translateX: number },
    { translateY: number },
  ];
  return { x, y, opacity: Number(opacity) };
}

test.each([
  ["sunrise", "2026-12-26T08:20:00-07:00", "sun", "left"],
  ["midday", "2026-12-26T12:24:00-07:00", "sun", "middle"],
  ["sunset", "2026-12-26T16:30:00-07:00", "sun", "right"],
  ["nightfall", "2026-12-26T19:00:00-07:00", "moon", "left"],
  ["midnight", "2026-12-27T00:24:00-07:00", "moon", "middle"],
  ["the end of the night", "2026-12-27T06:00:00-07:00", "moon", "right"],
] as const)(
  "at %s the sky follows the clock, the same in light and dark mode",
  async (...moment) => {
    const [, time, up, side] = moment;
    const seen = [];
    for (const mode of ["light", "dark"] as const) {
      jest.setSystemTime(new Date(time));
      jest.mocked(useColorScheme).mockReturnValue(mode);
      await open({ reduceMotion: true });
      seen.push({ sun: drawn("sun"), moon: drawn("moon") });
      await screen.unmount();
    }
    const [light, dark] = seen;
    expect(dark).toEqual(light);

    const [shown, hidden] = up === "sun" ? [light?.sun, light?.moon] : [light?.moon, light?.sun];
    expect(shown?.opacity).toBeGreaterThan(0.9);
    expect(hidden?.opacity).toBe(0);
    const third = Math.floor((shown?.x ?? 0) / 130);
    expect(["left", "middle", "right"][third]).toBe(side);
  },
);

test("coming back to the app shows the right hour at once", async () => {
  const listen = jest.spyOn(AppState, "addEventListener");
  const paint = jest.spyOn(painter, "paint");
  await open();
  expect(paint.mock.lastCall?.[0].sky.sunHeight).toBeGreaterThan(20);
  jest.setSystemTime(new Date("2027-01-10T23:00:00-07:00"));
  await act(() => {
    listen.mock.calls.forEach(([, change]) => {
      change("active");
    });
  });
  expect(paint.mock.lastCall?.[0].sky.sunHeight).toBeLessThan(-20);
});

test("the top bar folds as the screen scrolls, and opens again at the top", async () => {
  // The phone moves the scroll value itself, which a test cannot do, so this sets it by hand.
  const listen = jest.spyOn(Animated, "event");
  const { rerender } = await open();
  const scroll = listen.mock.lastCall?.[0][0] as {
    nativeEvent: { contentOffset: { y: Animated.Value } };
  };
  const scrollTo = async (y: number) => {
    scroll.nativeEvent.contentOffset.y.setValue(y);
    await rerender(<Valley />);
  };
  const title = () => screen.getByTestId("bar title");

  expect(title()).toHaveStyle({ transform: [{ translateY: 0 }, { scale: 1 }] });
  await scrollTo(300);
  expect(title()).toHaveStyle({ transform: [{ translateY: -5 }, { scale: 0.773 }] });
  await scrollTo(0);
  expect(title()).toHaveStyle({ transform: [{ translateY: 0 }, { scale: 1 }] });
});

test("pulling the screen down loads it again, only where there is something to load", async () => {
  const onPull = jest.fn();
  const { rerender } = await open({ refresh: { isRunning: false, onPull } });
  const pull = () =>
    (
      screen.getByTestId("sky screen").props.refreshControl as
        ReactElement<RefreshControlProps> | undefined
    )?.props;
  await act(() => pull()?.onRefresh?.());
  expect(onPull).toHaveBeenCalledTimes(1);
  expect(pull()?.refreshing).toBe(false);
  await rerender(<Valley refresh={{ isRunning: true, onPull }} />);
  expect(pull()?.refreshing).toBe(true);

  await rerender(<Valley />);
  expect(pull()).toBeUndefined();
});
