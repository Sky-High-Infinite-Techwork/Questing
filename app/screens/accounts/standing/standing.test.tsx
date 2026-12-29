// Runs the account page, the red row and the stop at the first tap on a real database and a stand-in server.
import type { ActionResult } from "@questing/shared/action";
import type { loadMyStanding } from "@questing/shared/actions/standing";
import { NavigationContainer } from "@react-navigation/native";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import { Button } from "react-native";

import { openReads, type Reads } from "../../../data/open-reads";
import { ReadsContext } from "../../../data/use-read";
import { type Database, openDatabase } from "../../../store/database";
import { newFolder } from "../../../store/fake-sqlite";
import { steps } from "../../../store/tables";
import { show } from "../../../ui/testing";
import { AccountPage } from "./account-page";
import { StandingRow } from "./standing-row";
import { useUnlessPaused } from "./use-standing";

jest.mock("../../../outbox/good-moments", () => ({ onGoodMoment: () => jest.fn() }));
jest.mock("expo-sqlite", () => jest.requireActual<object>("../../../store/fake-sqlite"));
jest.mock("expo-crypto", () => {
  const { randomUUID } = jest.requireActual<{ randomUUID: () => string }>("node:crypto");
  return { randomUUID };
});

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);

type Standing = Extract<ActionResult<typeof loadMyStanding>, { ok: true }>["data"];

const paused = {
  standing: "paused",
  reason: "abusing_disputes",
  why: "Two people said the job wasn’t done.",
  pausedAt: "2026-12-14T18:00:00.000Z",
  side: null,
} satisfies Standing;
const closed = {
  standing: "closed",
  reason: "scamming",
  why: "You asked people to pay outside the app.",
  closedAt: "2026-12-16T18:00:00.000Z",
  appeal: null,
} satisfies Standing;
const said = "I finished the fence and sent photos.";
const sentAt = "2026-12-17T18:00:00.000Z";

let database: Database;
let hasSignal: boolean;
let standing: Standing;
let reads: Reads;

beforeEach(async () => {
  hasSignal = true;
  standing = paused;
  jest.spyOn(globalThis, "fetch").mockImplementation(((url: string) => {
    if (!hasSignal) return Promise.reject(new TypeError("Network request failed"));
    const account = {
      accountId: "11111111-1111-4111-8111-111111111111",
      firstName: "Pat",
      town: "Boise",
      findsWork: true,
      postsQuests: false,
      isIdVerified: true,
      standing: standing.standing,
    };
    const data = url.endsWith("/loadMyStanding") ? standing : account;
    return Promise.resolve(Response.json({ ok: true, data }));
  }) as typeof fetch);
  database = await openDatabase(newFolder(), "ab".repeat(32), steps);
  reads = openPhone();
});

afterEach(async () => {
  await database.close();
  jest.restoreAllMocks();
});

const openPhone = () =>
  openReads({
    store: { accountId: "pat", read: database.read, write: database.write },
    signIn: { accountId: "pat", token: "pat-token" },
    serverUrl: "https://questing.test",
    onSignInEnded: jest.fn(),
    onUpdateNeeded: jest.fn(),
  });

const open = (page: React.ReactNode = <AccountPage />) =>
  show(
    <ReadsContext value={reads}>
      <NavigationContainer>{page}</NavigationContainer>
    </ReadsContext>,
  );

const sees = (words: string) => screen.findByText(words);

test("a paused person sees why, what still works, and only rows that lead somewhere", async () => {
  const onSupport = jest.fn();
  await open(<AccountPage onSupport={onSupport} onSignOut={jest.fn()} />);
  await sees("Your account is paused");
  await sees(paused.why);
  await sees("Safety and Call 911");
  expect(screen.queryByText("Sign out")).toBeNull();
  expect(screen.queryByText("Download my data")).toBeNull();
  await fireEvent.press(await screen.findByRole("button", { name: "Contact support" }));
  expect(onSupport).toHaveBeenCalledTimes(1);
});

test("a closed person sees the day it was decided, and can sign out", async () => {
  standing = closed;
  await open(<AccountPage onSignOut={jest.fn()} />);
  await sees("Your account is closed");
  await sees("A person on our team decided this on Dec 16");
  await sees("Signing up again");
  await sees("Sign out");
});

test("a decided appeal says so", async () => {
  standing = { ...closed, appeal: { words: said, sentAt, decidedAt: sentAt } };
  await open();
  await sees("Your appeal was decided");
});

test("an account that is open again says so", async () => {
  standing = { standing: "fine" };
  await open();
  await sees("Your account is open");
});

test("with no signal the page is the last one loaded", async () => {
  const first = await open();
  await sees("Your account is paused");
  await first.unmount();
  hasSignal = false;
  reads = openPhone();
  await open();
  await sees("Your account is paused");
  await sees("No signal. We’ll try again when you’re back online.");
});

const onSeeWhy = jest.fn();
const onStart = jest.fn();

function Post() {
  const unlessPaused = useUnlessPaused(onSeeWhy);
  return (
    <>
      <StandingRow onSeeWhy={onSeeWhy} />
      <Button
        title="Post a quest"
        onPress={() => {
          unlessPaused(onStart);
        }}
      />
    </>
  );
}

test("the row and the stop at the first tap work with no signal, and go once it is lifted", async () => {
  onSeeWhy.mockClear();
  const first = await open(<Post />);
  await sees("Your account is paused");
  await first.unmount();
  hasSignal = false;
  reads = openPhone();
  const second = await open(<Post />);
  await fireEvent.press(await sees("Your account is paused"));
  await fireEvent.press(screen.getByText("Post a quest"));
  expect(onSeeWhy).toHaveBeenCalledTimes(2);
  expect(onStart).not.toHaveBeenCalled();
  await second.unmount();

  hasSignal = true;
  standing = { standing: "fine" };
  reads = openPhone();
  await open(<Post />);
  await waitFor(() => {
    expect(screen.queryByText("Your account is paused")).toBeNull();
  });
  await act(() => Promise.resolve());
  await fireEvent.press(screen.getByText("Post a quest"));
  expect(onStart).toHaveBeenCalledTimes(1);
});
