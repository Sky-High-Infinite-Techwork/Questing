import { fireEvent, screen } from "@testing-library/react-native";
import { Platform } from "react-native";

import { phoneLookup } from "../../../location/address-lookup";
import { show } from "../../../ui/testing";
import { findPlace } from "./place-lookup";
import { PlaceSheet } from "./place-sheet";

jest.mock("./place-lookup", () => ({ findPlace: jest.fn() }));
jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
  jest.useRealTimers();
});

const saved = {
  address: "123 Sample St",
  town: "Afton",
  state: "WY",
  latitude: 42.72,
  longitude: -110.93,
};
const tap = (name: string) => fireEvent.press(screen.getByRole("button", { name }));

test("a saved place needs no location or signal", async () => {
  const pick = jest.fn();
  await show(<PlaceSheet saved={[saved]} online={false} onClose={jest.fn()} onPick={pick} />);
  await tap("123 Sample St, Afton");
  expect(pick).toHaveBeenCalledWith(saved);
  expect(findPlace).not.toHaveBeenCalled();
});

test("explains Android permission before Save and keeps the address on refusal", async () => {
  jest.replaceProperty(Platform, "OS", "android");
  const pick = jest.fn();
  jest.mocked(findPlace).mockResolvedValueOnce("permission").mockResolvedValueOnce(saved);
  await show(<PlaceSheet saved={[]} online onClose={jest.fn()} onPick={pick} />);
  await fireEvent.changeText(screen.getByLabelText("Address"), saved.address);
  await tap("Town");
  await tap("Afton");
  expect(screen.getByText(/Your phone needs location/)).toBeVisible();
  expect(findPlace).not.toHaveBeenCalled();
  await tap("Save");
  expect(screen.getByText(/Allow location/)).toBeVisible();
  expect(pick).not.toHaveBeenCalled();
  await tap("Use where I am now");
  expect(findPlace).toHaveBeenLastCalledWith(saved.address, "Afton", "here", phoneLookup);
  expect(pick).toHaveBeenCalledWith(saved);
});

test("a late answer cannot replace a choice after closing", async () => {
  const pick = jest.fn();
  const close = jest.fn();
  let finish: (result: typeof saved) => void = () => {
    throw new Error("lookup never started");
  };
  jest.mocked(findPlace).mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await show(<PlaceSheet saved={[]} online onClose={close} onPick={pick} />);
  await fireEvent.changeText(screen.getByLabelText("Address"), saved.address);
  await tap("Town");
  await tap("Afton");
  await tap("Save");
  await tap("Close");
  expect(close).toHaveBeenCalledTimes(1);
  finish(saved);
  await Promise.resolve();
  expect(pick).not.toHaveBeenCalled();
});
