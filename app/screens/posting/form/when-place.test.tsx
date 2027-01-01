import { act, fireEvent, screen } from "@testing-library/react-native";
import { useState } from "react";

import { Button } from "../../../ui/button";
import { show } from "../../../ui/testing";
import { newDraft } from "./draft";
import { jobInstants } from "./job-days";
import { findPlace } from "./place-lookup";
import { WhenPlace } from "./when-place";

jest.mock("./place-lookup", () => ({ findPlace: jest.fn() }));
jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);

const saved = {
  address: "123 Sample St",
  town: "Afton",
  state: "WY",
  latitude: 42.72,
  longitude: -110.93,
};
const button = (name: string) => screen.getByRole("button", { name });
const tap = (name: string) => fireEvent.press(button(name));

function Form({ start = 540, end = 720 }) {
  const [draft, setDraft] = useState({ ...newDraft(new Date()), start, end });
  const [account, setAccount] = useState("pat");
  return (
    <>
      <Button
        label="Switch"
        onPress={() => {
          setAccount("sam");
          setDraft(newDraft(new Date()));
        }}
      />
      <WhenPlace
        accountId={account}
        draft={draft}
        saved={account === "pat" ? [saved] : []}
        online={false}
        onChange={(change) => {
          setDraft((current) => ({ ...current, ...change }));
        }}
      />
    </>
  );
}

beforeEach(() => {
  jest.useFakeTimers({ now: new Date("2028-01-31T18:00Z") });
});
afterEach(() => {
  jest.useRealTimers();
});

test("calendar and offline saved place update the same draft", async () => {
  await show(<Form />);
  expect(button("Tomorrow")).toBeSelected();
  await tap("Today");
  expect(button("Today")).toBeSelected();
  await tap("Pick a date");
  await tap("Next month");
  await tap("Tue, Feb 29");
  expect(button("Tue, Feb 29")).toBeSelected();
  await tap("Add the address");
  await tap("123 Sample St, Afton");
  expect(screen.getByText("Your place · Afton")).toBeVisible();
  expect(button("Tue, Feb 29")).toBeSelected();
  expect(findPlace).not.toHaveBeenCalled();
});

test("switching accounts closes the old sheet and removes its places", async () => {
  await show(<Form />);
  const switchAccount = button("Switch");
  await tap("Add the address");
  expect(button("123 Sample St, Afton")).toBeVisible();
  await fireEvent.press(switchAccount);
  expect(screen.queryByLabelText("Address")).toBeNull();
  await tap("Add the address");
  expect(screen.queryByText(/123 Sample/)).toBeNull();
});

test("moving either edge preserves at least half an hour", async () => {
  await show(<Form start={300} end={330} />);
  expect(button("Starts 30 minutes earlier")).toBeDisabled();
  expect(button("Ends 30 minutes earlier")).toBeDisabled();
  await tap("Starts 30 minutes later");
  expect(screen.getByText("6:00 AM")).toBeVisible();
  await tap("Ends 30 minutes earlier");
  expect(screen.getByText("5:00 AM")).toBeVisible();
  expect(screen.getByText("30 min window")).toBeVisible();
});

test("the latest window ends on the same job day", async () => {
  await show(<Form start={1350} end={1380} />);
  expect(button("Starts 30 minutes later")).toBeDisabled();
  expect(button("Ends 30 minutes later")).toBeDisabled();
  await tap("Starts 30 minutes earlier");
  expect(screen.getByText("30 min window")).toBeVisible();
  await tap("Ends 30 minutes later");
  expect(screen.getByText("1 hr window")).toBeVisible();
});

test.each([
  ["2026-03-08", "2026-03-08T11:00:00.000Z", "2026-03-09T05:00:00.000Z"],
  ["2026-11-01", "2026-11-01T12:00:00.000Z", "2026-11-02T06:00:00.000Z"],
])("Denver job hours on clock change day %s", (day, startsAt, endsAt) => {
  expect(jobInstants({ day, start: 300, end: 1380 })).toEqual({ startsAt, endsAt });
});

test("moving the start keeps how long the job is, up to the end of the day", async () => {
  await show(<Form start={540} end={720} />);
  await tap("Starts 30 minutes later");
  expect(screen.getByText("9:30 AM")).toBeVisible();
  expect(screen.getByText("12:30 PM")).toBeVisible();
  expect(screen.getByText("3 hr window")).toBeVisible();
});

test("Today is off once it is too late to start a job today", async () => {
  // 11 PM in Denver.
  jest.setSystemTime(new Date("2028-02-01T06:00:00Z"));
  await show(<Form />);
  expect(button("Today")).toBeDisabled();
  expect(button("Tomorrow")).toBeEnabled();
});

test("the selected job date stays fixed across Denver midnight", async () => {
  jest.setSystemTime(new Date("2028-02-01T06:59:45Z"));
  await show(<Form />);
  expect(button("Tomorrow")).toBeSelected();
  await act(async () => {
    await jest.advanceTimersByTimeAsync(60_000);
  });
  expect(button("Today")).toBeSelected();
});

test("an offline lookup keeps the typed address and allows a saved alternative", async () => {
  await show(<Form />);
  await tap("Add the address");
  await fireEvent.changeText(screen.getByLabelText("Address"), "42 Sample St");
  await tap("Town");
  await tap("Afton");
  await tap("Save");
  expect(screen.getByText(/No signal/)).toBeVisible();
  expect(screen.getByDisplayValue("42 Sample St")).toBeVisible();
  await tap("123 Sample St, Afton");
  expect(button("Change")).toBeVisible();
  expect(findPlace).not.toHaveBeenCalled();
});
