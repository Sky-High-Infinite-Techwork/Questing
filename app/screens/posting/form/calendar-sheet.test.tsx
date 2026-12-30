import { fireEvent, screen } from "@testing-library/react-native";

import { show } from "../../../ui/testing";
import { CalendarSheet } from "./calendar-sheet";
import { jobDays } from "./job-days";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);

afterEach(() => {
  jest.useRealTimers();
});

test.each([
  ["2027-01-01T06:59Z", "2026-12-31", "2027-01-01"],
  ["2027-01-01T07:00Z", "2027-01-01", "2027-01-02"],
  ["2028-03-01T06:59Z", "2028-02-29", "2028-03-01"],
  ["2026-03-09T05:59Z", "2026-03-08", "2026-03-09"],
  ["2026-11-02T06:59Z", "2026-11-01", "2026-11-02"],
])("job day at %s ignores the phone clock zone", (instant, today, tomorrow) => {
  expect(jobDays(new Date(instant))).toMatchObject({ today, tomorrow });
});

const button = (name: string) => screen.getByRole("button", { name });
test("the offline calendar stops at the last day of next month", async () => {
  jest.useFakeTimers({ now: new Date("2028-01-31T18:00Z") });
  const pick = jest.fn();
  await show(<CalendarSheet selected="2028-02-01" onPick={pick} onClose={jest.fn()} />);
  expect(button("Previous month")).toBeDisabled();
  expect(button("Sun, Jan 30")).toBeDisabled();
  expect(button("Today")).toBeEnabled();
  await fireEvent.press(button("Next month"));
  expect(button("Tomorrow")).toBeSelected();
  expect(button("Next month")).toBeDisabled();
  await fireEvent.press(button("Tue, Feb 29"));
  expect(pick).toHaveBeenCalledWith("2028-02-29");
});

test("a tap after midnight refreshes instead of picking yesterday", async () => {
  jest.useFakeTimers({ now: new Date("2027-01-01T06:59Z") });
  const pick = jest.fn();
  await show(<CalendarSheet selected="2026-12-31" onPick={pick} onClose={jest.fn()} />);
  jest.setSystemTime(new Date("2027-01-01T07:00Z"));
  await fireEvent.press(button("Today"));
  expect(pick).not.toHaveBeenCalled();
  await fireEvent.press(button("Today"));
  expect(pick).toHaveBeenCalledWith("2027-01-01");
});
