import { act, render } from "@testing-library/react-native";
import type { ReactElement } from "react";
import { AccessibilityInfo } from "react-native";

import * as painter from "../look/paint";
import { SkyScreen } from "../look/sky-screen";
import { ThemeProvider } from "../theme/theme";
import JourneyApp from "./journey-app";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);
jest.mock("./probe", () => ({}));
jest.mock("./outbox-check", () => ({
  watchShownReads: () => () => undefined,
  lookAtShownReads: () => null,
  people: null,
}));
jest.mock("./store-check", () => ({ storeIsFree: Promise.resolve() }));
// Home's own valley, without the sign-in and the server around it.
jest.mock("../App", () => ({ __esModule: true, default: () => mockValley() }));

function mockValley() {
  return (
    <ThemeProvider>
      <SkyScreen weather="clear" title={null} heading={null} endSpace={0} isPaused={false} />
    </ThemeProvider>
  );
}

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

/** How much snow falls on the sky at noon or midnight on this day. */
async function snowOn(day: Date, app: ReactElement): Promise<number | undefined> {
  jest.useFakeTimers({ now: day });
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(false);
  const paint = jest.spyOn(painter, "paint");
  const { unmount } = await render(app);
  await act(async () => {
    await jest.advanceTimersByTimeAsync(10);
  });
  const { air } = paint.mock.results.at(-1)?.value as painter.Scene;
  await unmount();
  return air.snow;
}

// The phone run checks that Home moves. Without snow, seeds or leaves, only plants sway a little.
test("the phone run's app has the same falling snow all year, day and night", async () => {
  const amounts = new Set<number | undefined>();
  for (let month = 0; month < 12; month += 1)
    for (const day of [5, 20])
      for (const hour of [0, 12])
        amounts.add(await snowOn(new Date(2027, month, day, hour), <JourneyApp />));
  expect(amounts.size).toBe(1);
  expect([...amounts][0]).toBeGreaterThan(0.5);
});

test("every other build follows the date", async () => {
  expect(await snowOn(new Date(2027, 3, 5, 12), mockValley())).toBe(0);
  expect(await snowOn(new Date(2027, 0, 5, 12), mockValley())).toBeGreaterThan(0.5);
});
