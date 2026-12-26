import { finishOnboarding as contract } from "@questing/shared/actions/accounts";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { AccessibilityInfo, Pressable, Text } from "react-native";

import { ThemeProvider } from "../../../theme/theme";
import type { FinishOnboarding } from "../signup/account-actions";
import { Onboarding } from "./onboarding";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);

const saved = { ok: true, data: { accountId: "0b7f8a52-6f0e-4b8e-9a35-0a4c5a1f2d10" } } as const;

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(true);
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

const tap = (name: string) => fireEvent.press(screen.getByRole("button", { name }));
const pick = (name: string) => fireEvent.press(screen.getByRole("radio", { name }));
const toggle = (name: string) => fireEvent.press(screen.getByRole("checkbox", { name }));
const type = (label: string, typed: string) =>
  fireEvent.changeText(screen.getByLabelText(label), typed);
const title = (name: string) => screen.getByRole("header", { name });

async function open() {
  const finishOnboarding = jest.fn<ReturnType<FinishOnboarding>, Parameters<FinishOnboarding>>(() =>
    Promise.resolve(saved),
  );
  const ask = {
    location: jest.fn(() => Promise.resolve(true)),
    notifications: jest.fn(() => Promise.resolve(true)),
  };
  const onStart = jest.fn();
  await render(
    <ThemeProvider>
      <Onboarding
        joinWaitlist={jest.fn()}
        finishOnboarding={finishOnboarding}
        ask={ask}
        renderIdStep={({ onNext }) => (
          <>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                onNext(true);
              }}
            >
              <Text>Verified</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                onNext(false);
              }}
            >
              <Text>Later</Text>
            </Pressable>
          </>
        )}
        onStart={onStart}
      />
    </ThemeProvider>,
  );
  return { finishOnboarding, ask, onStart };
}

async function promiseAll() {
  for (const box of screen.getAllByRole("checkbox")) await fireEvent.press(box);
  await tap("Continue");
}

/** Someone who only posts, up to the permissions. */
async function openPermissions() {
  const opened = await open();
  await pick("Afton");
  await tap("Continue");
  await toggle("Post quests");
  await tap("Continue");
  await tap("Later");
  await tap("Skip for now");
  await promiseAll();
  expect(title("Two quick permissions")).toBeVisible();
  return opened;
}

test("a person who answers everything is saved once and starts exploring", async () => {
  const { finishOnboarding, onStart } = await open();
  await pick("Thayne");
  await tap("5 miles more");
  await tap("Continue");
  await toggle("Find work");
  await toggle("Firewood");
  await tap("Continue");
  await tap("Verified");
  await type("Name", " Maria Ellis ");
  await type("Phone", "3075550142");
  await pick("Parent");
  await tap("Continue");
  await promiseAll();
  await pick("Allow, Location");
  await pick("Not now, Notifications");
  expect(finishOnboarding).not.toHaveBeenCalled();
  await tap("Continue");
  expect(finishOnboarding).toHaveBeenCalledTimes(1);
  const sent = finishOnboarding.mock.lastCall?.[0];
  expect(sent).toEqual({
    town: "Thayne",
    travelRadiusMiles: 30,
    findsWork: true,
    postsQuests: false,
    jobTypes: ["Firewood"],
    emergencyContact: { name: "Maria Ellis", phone: "3075550142", relationship: "Parent" },
    promiseAccepted: true,
  });
  expect(contract.input.safeParse(sent).success).toBe(true);
  expect(title("You’re all set")).toBeVisible();
  for (const line of [
    "ID verified",
    "Thayne, WY · 30 mi",
    "1 kind of work",
    "Maria Ellis · emergency contact",
  ]) {
    expect(screen.getByText(line)).toBeVisible();
  }
  await tap("Start exploring");
  expect(onStart).toHaveBeenCalledTimes(1);
});

test("what was left for later is listed at the end", async () => {
  const { finishOnboarding } = await openPermissions();
  await pick("Not now, Location");
  await pick("Not now, Notifications");
  await tap("Continue");
  expect(finishOnboarding.mock.lastCall?.[0].emergencyContact).toBeNull();
  expect(screen.getByText("Verify your ID before your first apply or post")).toBeVisible();
  expect(screen.getByText("Posting quests")).toBeVisible();
  expect(screen.getByText("Add an emergency contact in Settings")).toBeVisible();
});

test("answers survive going back, and dropped ones are not sent", async () => {
  const { finishOnboarding } = await open();
  await pick("Alpine");
  await tap("Continue");
  await toggle("Find work");
  await toggle("Painting");
  await tap("Back");
  expect(screen.getByRole("radio", { name: "Alpine" })).toBeChecked();
  await tap("Continue");
  expect(screen.getByRole("checkbox", { name: "Painting" })).toBeChecked();
  await toggle("Find work");
  await toggle("Post quests");
  await tap("Continue");
  await tap("Later");
  await type("Name", "Maria");
  await type("Phone", "3075550142");
  await pick("Friend");
  await tap("Skip for now");
  await promiseAll();
  await pick("Allow, Location");
  await tap("Back");
  expect(screen.getByRole("checkbox", { name: "I’m 18 or older" })).toBeChecked();
  await tap("Continue");
  expect(screen.getByRole("radio", { name: "Allow, Location" })).toBeChecked();
  await pick("Not now, Notifications");
  await tap("Continue");
  expect(finishOnboarding).toHaveBeenCalledWith(
    expect.objectContaining({ findsWork: false, jobTypes: [], emergencyContact: null }),
  );
});

test("every promise has to be checked", async () => {
  await open();
  await pick("Afton");
  await tap("Continue");
  await toggle("Post quests");
  await tap("Continue");
  await tap("Later");
  await tap("Skip for now");
  await toggle("I’m 18 or older");
  await tap("Continue");
  expect(screen.getByText("Check each one to continue")).toBeVisible();
  expect(title("The Questing promise")).toBeVisible();
});

test("the phone is only asked after Allow, and its no counts as not now", async () => {
  const { ask, finishOnboarding } = await openPermissions();
  ask.location.mockResolvedValueOnce(false);
  await pick("Not now, Notifications");
  expect(ask.notifications).not.toHaveBeenCalled();
  await tap("Continue");
  expect(screen.getByText("Choose Allow or Not now for each")).toBeVisible();
  expect(finishOnboarding).not.toHaveBeenCalled();
  await pick("Allow, Location");
  expect(ask.location).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("radio", { name: "Not now, Location" })).toBeChecked();
});

test.each([
  ["no_signal", "That didn’t send. Nothing was lost. Try again."],
  ["outside_area", "Questing is not in that town yet."],
] as const)("%s keeps the answers, and it can be tried again", async (code, words) => {
  const { finishOnboarding } = await openPermissions();
  finishOnboarding.mockResolvedValueOnce({
    ok: false,
    code,
    message: "Questing is not in that town yet.",
  });
  await pick("Allow, Location");
  await pick("Allow, Notifications");
  await tap("Continue");
  expect(screen.getByText(words)).toBeVisible();
  await tap("Continue");
  expect(title("You’re all set")).toBeVisible();
});

test("a fast second tap or Back while saving does nothing", async () => {
  const { finishOnboarding } = await openPermissions();
  let answer = (_: typeof saved) => {};
  const waiting = new Promise<typeof saved>((resolve) => {
    answer = resolve;
  });
  finishOnboarding.mockReturnValueOnce(waiting);
  await pick("Allow, Location");
  await pick("Allow, Notifications");
  await tap("Continue");
  await tap("Saving…");
  await tap("Back");
  expect(title("Two quick permissions")).toBeVisible();
  await act(async () => {
    answer(saved);
    await waiting;
  });
  expect(finishOnboarding).toHaveBeenCalledTimes(1);
  expect(title("You’re all set")).toBeVisible();
});
