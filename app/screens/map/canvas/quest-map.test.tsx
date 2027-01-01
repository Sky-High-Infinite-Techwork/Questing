import { act, fireEvent, render, screen } from "@testing-library/react-native";
import type { ReactNode } from "react";

import type { Pin } from "./pin-shapes";
import { onScreen } from "./places";
import { QuestMap, START_LIMIT_MS } from "./quest-map";

type Said = Record<string, (event?: { nativeEvent: object }) => void>;
const mockSaid: { map: Said; source: Said; layers: object[]; isBroken: boolean } = {
  map: {},
  source: {},
  layers: [],
  isBroken: false,
};
jest.mock("@maplibre/maplibre-react-native", () => ({
  Map: ({ children, ...said }: { children: ReactNode }) => {
    if (mockSaid.isBroken) throw new Error("The map view broke.");
    mockSaid.map = said;
    return children;
  },
  Camera: () => null,
  Images: () => null,
  GeoJSONSource: ({ children, ...said }: { children: ReactNode }) => {
    mockSaid.source = said;
    return children;
  },
  Layer: (said: object) => {
    mockSaid.layers.push(said);
    return null;
  },
}));

const start = { lat: 42.725, lng: -110.932, zoom: 13 };
const size = { width: 400, height: 800 };
const pins: Pin[] = [
  { id: "a", spoken: "Mow a lawn, $45", words: "$45", look: "ordinary", ...start },
  { id: "b", spoken: "Move a couch, $60", words: "$60", look: "ordinary", ...start, lat: 42.72 },
  { id: "far", spoken: "Far away, $10", words: "$10", look: "ordinary", ...start, lat: 44 },
];
const onOpen = jest.fn();
const onCantStart = jest.fn();

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockSaid.isBroken = false;
});
afterEach(() => {
  jest.useRealTimers();
});

const show = () =>
  render(
    <QuestMap
      start={start}
      mapStyle="https://questing.test/style.json"
      pins={pins}
      look="light"
      textSize={1}
      onOpen={onOpen}
      onCantStart={onCantStart}
    />,
  );

async function begin() {
  await show();
  await act(() => {
    mockSaid.map["onDidFinishLoadingMap"]?.();
  });
  const layers = screen.root?.queryAll((view) => typeof view.props["onLayout"] === "function");
  await fireEvent(layers?.[0] as never, "layout", { nativeEvent: { layout: size } });
}

test("the screen reader finds each pin that shows, and opens it", async () => {
  await begin();
  expect(
    screen.getAllByRole("button").map((pin) => pin.props["accessibilityLabel"] as string),
  ).toEqual(["Mow a lawn, $45", "Move a couch, $60"]);
  await fireEvent(screen.getByLabelText("Move a couch, $60"), "accessibilityTap");
  expect(onOpen).toHaveBeenLastCalledWith("b");
  await fireEvent(screen.getByLabelText("Mow a lawn, $45"), "accessibilityAction", {
    nativeEvent: { actionName: "activate" },
  });
  expect(onOpen).toHaveBeenLastCalledWith("a");
});

test("the screen reader's boxes are gone while the map moves, and come back where the pins are", async () => {
  await begin();
  const before = screen.getByLabelText("Mow a lawn, $45").props["style"] as object;
  await act(() => mockSaid.map["onRegionWillChange"]?.());
  expect(screen.queryAllByRole("button")).toEqual([]);
  const center = [start.lng, start.lat - 0.002];
  await act(() =>
    mockSaid.map["onRegionDidChange"]?.({ nativeEvent: { center, zoom: start.zoom } }),
  );
  expect(screen.getByLabelText("Mow a lawn, $45").props["style"]).not.toEqual(before);
});

test("a finger opens the pin it is on", async () => {
  await begin();
  const features = pins.slice(0, 2).map(({ id }) => ({ properties: { id } }));
  await act(() =>
    mockSaid.source["onPress"]?.({ nativeEvent: { features, lngLat: [start.lng, 42.7205] } }),
  );
  // The finger is a few points above the second pin's spot.
  expect(onScreen({ ...start, lat: 42.7205 }, start, size).y).toBeLessThan(
    onScreen({ ...start, lat: 42.72 }, start, size).y,
  );
  expect(onOpen).toHaveBeenCalledWith("b");
});

test("a map that doesn't start in time says so once", async () => {
  await show();
  await act(() => {
    jest.advanceTimersByTime(START_LIMIT_MS - 1);
  });
  expect(onCantStart).not.toHaveBeenCalled();
  await act(() => {
    jest.advanceTimersByTime(START_LIMIT_MS);
  });
  expect(onCantStart).toHaveBeenCalledTimes(1);
});

test("a map that started never says it can't", async () => {
  await begin();
  await act(() => {
    jest.advanceTimersByTime(START_LIMIT_MS * 2);
  });
  expect(onCantStart).not.toHaveBeenCalled();
});

test("a map that breaks says it can't start, and the screen stays", async () => {
  mockSaid.isBroken = true;
  const log = jest.spyOn(console, "error").mockImplementation();
  await show();
  expect(onCantStart).toHaveBeenCalledTimes(1);
  log.mockRestore();
});
