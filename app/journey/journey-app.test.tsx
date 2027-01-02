import { act, render, screen } from "@testing-library/react-native";
import type { ReactElement, ReactNode } from "react";
import { AccessibilityInfo, Text } from "react-native";

import type { Reads } from "../data/open-reads";
import { ReadsContext } from "../data/use-read";
import * as painter from "../look/paint";
import * as scenery from "../look/scenery";
import { SkyScreen } from "../look/sky-screen";
import { ThemeProvider } from "../theme/theme";
import JourneyApp from "./journey-app";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);
jest.mock("expo-network", () => ({ addNetworkStateListener: () => ({ remove: jest.fn() }) }));
jest.mock("./probe", () => ({}));
jest.mock("./outbox-check", () => ({
  watchStandIn: () => () => undefined,
  lookAtStandIn: () => mockIsStandInShown,
  people: null,
}));
jest.mock("./map-proof", () => ({
  keptMapSetup: () => null,
  askForMap: () => Promise.resolve(mockIsMapAsked),
  MapProof: () => mockMap(),
}));
jest.mock("./store-check", () => ({ storeIsFree: Promise.resolve() }));
// Home's own valley, without the sign-in and the server around it.
jest.mock("../App", () => ({
  __esModule: true,
  default: ({ home }: { home?: ReactNode }) => (home ? mockHome(home) : mockValley()),
}));

let mockIsStandInShown = false;
let mockIsMapAsked = false;

function mockMap() {
  return <Text>The map alone</Text>;
}

function mockHome(home: ReactNode) {
  return <ThemeProvider>{home}</ThemeProvider>;
}

function mockValley() {
  return (
    <ThemeProvider>
      <SkyScreen weather="clear" title={null} heading={null} endSpace={0} isPaused={false} />
    </ThemeProvider>
  );
}

afterEach(() => {
  mockIsStandInShown = false;
  mockIsMapAsked = false;
  jest.restoreAllMocks();
  jest.useRealTimers();
});

/** How much snow falls on the sky at noon or midnight on this day. */
async function snowOn(day: Date, app: ReactElement): Promise<number> {
  jest.useFakeTimers({ now: day });
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(false);
  // A missing render must never reuse the previous date's snow.
  const paint = jest.spyOn(painter, "paint").mockClear();
  const { unmount } = await render(app);
  await act(async () => {
    await jest.advanceTimersByTimeAsync(10);
  });
  const result = paint.mock.results.at(-1);
  await unmount();
  if (result?.type !== "return") throw new Error(`No scene painted for ${day.toISOString()}`);
  return result.value.air.snow;
}

// The phone run checks that Home moves. Without snow, seeds or leaves, only plants sway a little.
test("the phone run's app has the same falling snow all year, day and night", async () => {
  // Draw one full valley. The other dates still run SkyScreen and paint, which sets the snow
  // before Scenery draws the landscape and animates the flakes.
  const january = await snowOn(new Date(2027, 0, 1, 12), <JourneyApp />);
  jest.spyOn(scenery, "Scenery").mockReturnValue(<></>);
  const amounts = new Set([january]);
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

test("once the run asks, the signed-in person's saved account stands in for Home", async () => {
  mockIsStandInShown = true;
  const read = {
    status: "ready",
    data: { firstName: "Sam", town: "Afton" },
    update: null,
  } as const;
  const reads: Reads = {
    look: () => read,
    watch: () => () => undefined,
    load: () => Promise.resolve(),
    refresh: () => Promise.resolve(),
    close: () => undefined,
  };
  await render(
    <ReadsContext value={reads}>
      <JourneyApp />
    </ReadsContext>,
  );
  expect(await screen.findByText("Sam in Afton")).toBeOnTheScreen();
});

test("once the run asks, the map alone shows", async () => {
  mockIsMapAsked = true;
  await render(<JourneyApp />);
  expect(await screen.findByText("The map alone")).toBeOnTheScreen();
});
