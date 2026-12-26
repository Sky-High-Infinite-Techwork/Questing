import { act, render, screen } from "@testing-library/react-native";
import { AppState, Text } from "react-native";

import { ThemeProvider } from "../theme/theme";
import * as painter from "./paint";
import { SkyScreen } from "./sky-screen";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);

beforeEach(() => {
  jest.useFakeTimers({ now: new Date("2027-01-10T12:30:00-07:00") });
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

function Valley({ weather = "clear", isPaused = false }: Partial<Parameters<typeof SkyScreen>[0]>) {
  return (
    <ThemeProvider>
      <SkyScreen
        weather={weather}
        heading={<Text>Good morning</Text>}
        endSpace={100}
        isPaused={isPaused}
      >
        <Text>Next step</Text>
      </SkyScreen>
    </ThemeProvider>
  );
}

async function open() {
  const { rerender } = await render(<Valley />);
  return { rerender };
}

test("shows the words and what follows, and hides the picture from screen readers", async () => {
  await open();
  for (const words of ["Good morning", "Next step"]) {
    expect(screen.getByText(words)).toBeVisible();
  }
  expect(screen.queryAllByRole("image")).toEqual([]);
});

test("the light follows the clock each minute, and stops while out of sight", async () => {
  const paint = jest.spyOn(painter, "paint");
  const { rerender } = await open();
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
