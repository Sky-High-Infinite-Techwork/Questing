import { serviceTowns } from "@questing/shared/service-area";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { AccessibilityInfo, BackHandler } from "react-native";

import { ThemeProvider } from "../../../theme/theme";
import { CHECK, outlines } from "../../../ui/testing";
import type { JoinWaitlist } from "./account-actions";
import { HomeAreaStep } from "./home-area-step";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);

const joined = { ok: true, data: {} } as const;

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(true);
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

async function open() {
  const joinWaitlist = jest.fn<ReturnType<JoinWaitlist>, Parameters<JoinWaitlist>>(() =>
    Promise.resolve(joined),
  );
  const onPicked = jest.fn();
  await render(
    <ThemeProvider>
      <HomeAreaStep joinWaitlist={joinWaitlist} picked={null} onPicked={onPicked} />
    </ThemeProvider>,
  );
  return { joinWaitlist, onPicked };
}

const tap = (name: string) => fireEvent.press(screen.getByRole("button", { name }));
const pick = (name: string) => fireEvent.press(screen.getByRole("radio", { name }));

test("a person picks one town and moves on", async () => {
  const { onPicked } = await open();
  expect(screen.getByRole("header", { name: "Where do you live?" })).toBeVisible();
  expect(screen.getAllByRole("radio", { name: /^[^0-9]+$/ })).toHaveLength(18);
  await pick("Thayne");
  await pick("La Barge");
  expect(screen.getByRole("radio", { name: "La Barge" })).toBeChecked();
  expect(screen.getByRole("radio", { name: "Thayne" })).not.toBeChecked();
  await tap("Continue");
  expect(onPicked).toHaveBeenCalledWith({ town: "La Barge", travelRadiusMiles: 25 });
});

test("Continue without a town asks for one", async () => {
  const { onPicked } = await open();
  await tap("Continue");
  expect(screen.getByText("Pick the town you live in")).toBeVisible();
  expect(onPicked).not.toHaveBeenCalled();
  await pick("Afton");
  expect(screen.queryByText("Pick the town you live in")).toBeNull();
});

test("a signed-in person has no way back to the used code", async () => {
  await open();
  expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
});

test("any distance can be picked, however far", async () => {
  const { onPicked } = await open();
  expect(screen.getByRole("radio", { name: "25 miles" })).toBeChecked();
  await pick("Afton");
  await pick("500 miles");
  await tap("More distance");
  await tap("Continue");
  expect(onPicked).toHaveBeenCalledWith({ town: "Afton", travelRadiusMiles: 600 });
});

test("a person who lives somewhere else joins the waitlist", async () => {
  const { joinWaitlist } = await open();
  await tap("I live somewhere else");
  expect(screen.getByRole("header", { name: "We’re not there yet" })).toBeVisible();
  await tap("Join the waitlist");
  expect(joinWaitlist).toHaveBeenCalledWith({ town: "somewhere else" });
  expect(screen.getByText("You’re on the list. We’ll text you the day it opens.")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Join the waitlist" })).toBeNull();
});

test("no signal on the waitlist says so, and it can be tried again", async () => {
  const { joinWaitlist } = await open();
  joinWaitlist.mockResolvedValueOnce({ ok: false, code: "no_signal", message: "No answer." });
  await tap("I live somewhere else");
  await tap("Join the waitlist");
  expect(screen.getByText("That didn’t send. Nothing was lost. Try again.")).toBeVisible();
  await tap("Join the waitlist");
  expect(screen.queryByText("That didn’t send. Nothing was lost. Try again.")).toBeNull();
  expect(screen.getByText("You’re on the list. We’ll text you the day it opens.")).toBeVisible();
});

test("a fast second tap joins once", async () => {
  const { joinWaitlist } = await open();
  let answer = (_: typeof joined) => {};
  const waiting = new Promise<typeof joined>((resolve) => {
    answer = resolve;
  });
  joinWaitlist.mockReturnValueOnce(waiting);
  await tap("I live somewhere else");
  await tap("Join the waitlist");
  await tap("Sending…");
  await act(async () => {
    answer(joined);
    await waiting;
  });
  expect(joinWaitlist).toHaveBeenCalledTimes(1);
});

test.each(["I live in Lincoln County", "Back"])("'%s' returns to the towns", async (name) => {
  const { onPicked } = await open();
  await pick("Afton");
  await tap("More distance");
  await tap("I live somewhere else");
  await tap(name);
  expect(screen.getByRole("radio", { name: "Afton" })).not.toBeChecked();
  expect(screen.getByLabelText("How far you will go, in miles")).toHaveDisplayValue("30");
  expect(onPicked).not.toHaveBeenCalled();
});

test("Android's back button leaves the waitlist for the towns, and the app from there", async () => {
  const listen = jest.spyOn(BackHandler, "addEventListener");
  await open();
  expect(listen).not.toHaveBeenCalled();
  await tap("I live somewhere else");
  await act(() => {
    expect(listen.mock.lastCall?.[1]({ timeStamp: 0 } as never)).toBe(true);
  });
  expect(screen.getByRole("header", { name: "Where do you live?" })).toBeVisible();
});

test("only the picked town has a check, so it shows without color", async () => {
  await open();
  for (const picked of serviceTowns) {
    await pick(picked);
    for (const town of serviceTowns) {
      expect(outlines("radio", town)).toEqual(town === picked ? [CHECK] : []);
    }
  }
});
