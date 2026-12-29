import { screen } from "@testing-library/react-native";

import { show } from "../../ui/testing";
import type { Quest } from "./places";
import { testQuest } from "./testing";
import { Top } from "./top";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);

const read = (changes: Partial<Quest>, { now = "2027-06-10T16:00:00.000Z", isOpen = true } = {}) =>
  show(<Top quest={testQuest(changes)} now={new Date(now)} milesAway={null} isOpen={isOpen} />);

test("a help request is free, not a paid job", async () => {
  await read({ kind: "help", pay: null });
  expect(screen.getByText("Free")).toBeOnTheScreen();
  expect(screen.getByText("Help request")).toBeOnTheScreen();
  expect(screen.queryByText("Paid job")).toBeNull();
});

test("only a job for today says it is the same day", async () => {
  await read({});
  expect(screen.queryByText("Same-day")).toBeNull();
  await screen.unmount();
  await read({}, { now: "2027-06-12T14:00:00.000Z" });
  expect(screen.getByText("Same-day")).toBeOnTheScreen();
});

test("a job that is taken says how often it repeats, not how to get it", async () => {
  await read({ repeats: "every_two_weeks" }, { isOpen: false });
  expect(screen.getByText("Every 2 weeks")).toBeOnTheScreen();
  expect(screen.queryByText("Apply")).toBeNull();
});
