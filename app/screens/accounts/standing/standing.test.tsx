// Runs the paused and closed account pages on a real database and a stand-in server.
import type { ActionResult } from "@questing/shared/action";
import type { loadMyStanding } from "@questing/shared/actions/standing";
import { NavigationContainer } from "@react-navigation/native";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import { AccessibilityInfo, Button } from "react-native";

import { createSend } from "../../../actions/send";
import { openReads, type Reads } from "../../../data/open-reads";
import { ReadsContext } from "../../../data/use-read";
import { createFakeServer, type FakeServer, refusal } from "../../../outbox/fake-server";
import { SendContext } from "../../../outbox/use-action";
import { type Database, openDatabase } from "../../../store/database";
import { newFolder } from "../../../store/fake-sqlite";
import type { Store } from "../../../store/people-store";
import { steps } from "../../../store/tables";
import { StoreContext } from "../../../store/use-kept";
import { show } from "../../../ui/testing";
import { ToastProvider } from "../../../ui/toast";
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
let server: FakeServer;
let standing: Standing;
let reads: Reads;

beforeEach(async () => {
  standing = paused;
  server = createFakeServer();
  // Jest's own stand-in answers nothing, and then a toast leaves at once.
  jest
    .spyOn(AccessibilityInfo, "getRecommendedTimeoutMillis")
    .mockImplementation((usual) => Promise.resolve(usual));
  // The two loads always tell the truth of the moment. The rest is the stand-in server's.
  jest.spyOn(globalThis, "fetch").mockImplementation((async (url: string, options: RequestInit) => {
    if (server.hasSignal && url.endsWith("/loadMyStanding")) {
      return Response.json({ ok: true, data: standing });
    }
    if (server.hasSignal && url.endsWith("/loadMyAccount")) {
      const data = {
        accountId: "11111111-1111-4111-8111-111111111111",
        firstName: "Pat",
        town: "Boise",
        findsWork: true,
        postsQuests: false,
        isIdVerified: true,
        standing: standing.standing,
      };
      return Response.json({ ok: true, data });
    }
    const response = await server.fetch(url, options as Parameters<FakeServer["fetch"]>[1]);
    const answer = (await response.json()) as { data?: object };
    return Response.json(answer.data ? { ...answer, data: { ...answer.data, sentAt } } : answer);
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
    serverUrl: server.address,
    onSignInEnded: jest.fn(),
    onUpdateNeeded: jest.fn(),
  });

const open = (page: React.ReactNode = <AccountPage />) =>
  show(
    <ReadsContext value={reads}>
      <StoreContext value={database as unknown as Store}>
        <SendContext
          value={createSend({
            serverUrl: server.address,
            readSessionToken: () => Promise.resolve("pat-token"),
          })}
        >
          <ToastProvider>
            <NavigationContainer>{page}</NavigationContainer>
          </ToastProvider>
        </SendContext>
      </StoreContext>
    </ReadsContext>,
  );

const sees = (words: string) => screen.findByText(words);
const box = () => screen.findByLabelText("What happened");
const press = async (label: string) => {
  await fireEvent.press(await screen.findByRole("button", { name: label }));
};
const write = async (words: string) => {
  await fireEvent.changeText(await box(), words);
};
const sentNames = () => server.asked.map(({ name }) => name);

test("a paused person sees why, what still works, and only rows that lead somewhere", async () => {
  const onSupport = jest.fn();
  await open(<AccountPage onSupport={onSupport} onSignOut={jest.fn()} />);
  await sees("Your account is paused");
  await sees(paused.why);
  await sees("Safety and Call 911");
  expect(screen.queryByText("Sign out")).toBeNull();
  expect(screen.queryByText("Download my data")).toBeNull();
  await press("Contact support");
  expect(onSupport).toHaveBeenCalledTimes(1);
});

test("a closed person sees the day it was decided, and can appeal and sign out", async () => {
  standing = closed;
  await open(<AccountPage onSignOut={jest.fn()} />);
  await sees("Your account is closed");
  await sees("A person on our team decided this on Dec 16");
  await sees("Signing up again");
  await sees("Sign out");
  await press("Appeal this");
  await write(`  ${said} `);
  standing = { ...closed, appeal: { words: said, sentAt, decidedAt: null } };
  await press("Send");
  await sees("Sent");
  await sees("Your appeal is in");
  expect(server.ran).toMatchObject([{ name: "appealClosing", input: { words: said } }]);
  expect(screen.queryByRole("button", { name: "Appeal this" })).toBeNull();
});

test("a decided appeal can't be sent again", async () => {
  standing = { ...closed, appeal: { words: said, sentAt, decidedAt: sentAt } };
  await open();
  await sees("Your appeal was decided");
  expect(screen.queryByRole("button", { name: "Appeal this" })).toBeNull();
});

test("an account that is open again says so", async () => {
  standing = { standing: "fine" };
  await open();
  await sees("Your account is open");
});

test("too few words are not sent, and the problem goes once they type on", async () => {
  await open();
  await press("Tell us your side");
  await write("No.      ");
  await press("Send");
  await sees("Tell us a little more first");
  expect(sentNames()).toEqual([]);
  await write(said);
  expect(screen.queryByText("Tell us a little more first")).toBeNull();
});

test("what they typed is still there after the app closes, until it is sent", async () => {
  const first = await open();
  await press("Tell us your side");
  await write(said);
  await first.unmount();

  const second = await open();
  await press("Tell us your side");
  await waitFor(async () => {
    expect(await box()).toHaveProp("value", said);
  });
  standing = { ...paused, side: { words: said, sentAt } };
  await press("Send");
  await sees("Sent");
  await sees("We have your side");
  await second.unmount();

  standing = paused;
  await open();
  await press("Tell us your side");
  expect(await box()).toHaveProp("value", "");
});

test("a new pause starts with an empty box", async () => {
  const first = await open();
  await press("Tell us your side");
  await write(said);
  await first.unmount();
  standing = { ...paused, pausedAt: "2026-12-20T18:00:00.000Z" };
  await open();
  await press("Tell us your side");
  expect(await box()).toHaveProp("value", "");
});

test("with no signal the page is the last one loaded, and sending waits for a signal", async () => {
  const first = await open();
  await sees("Your account is paused");
  await first.unmount();
  server.hasSignal = false;
  reads = openPhone();
  await open();
  await sees("Your account is paused");
  await sees("No signal. We’ll try again when you’re back online.");
  await press("Tell us your side");
  await write(said);
  await press("Send");
  expect((await screen.findAllByText("No signal. Connect to do this.")).length).toBeGreaterThan(0);
  expect(await box()).toHaveProp("value", said);
  expect(sentNames()).toEqual([]);
});

test("a lost answer says it may have gone through, and trying again sends it once", async () => {
  await open();
  await press("Tell us your side");
  await write(said);
  server.losesAnswers = true;
  await press("Send");
  await sees("This may have gone through. We’ll check when you’re back online.");
  server.losesAnswers = false;
  await press("Send");
  await sees("Sent");
  expect(sentNames()).toEqual(["tellYourSide", "tellYourSide"]);
  expect(server.ran).toHaveLength(1);
});

test("when the pause ended meanwhile, it says so and shows the account as it is now", async () => {
  await open();
  await press("Tell us your side");
  await write(said);
  server.says(refusal("not_paused", "Your account isn’t paused anymore."));
  standing = { standing: "fine" };
  await press("Send");
  await sees("Your account isn’t paused anymore.");
  await sees("Your account is open");
});

test("another refusal stays on the sheet with the words kept", async () => {
  await open();
  await press("Tell us your side");
  await write(said);
  server.says(refusal("too_many_tries", "Too many tries. Wait a minute."));
  await press("Send");
  await sees("Too many tries. Wait a minute.");
  expect(await box()).toHaveProp("value", said);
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
  server.hasSignal = false;
  reads = openPhone();
  const second = await open(<Post />);
  await fireEvent.press(await sees("Your account is paused"));
  await fireEvent.press(screen.getByText("Post a quest"));
  expect(onSeeWhy).toHaveBeenCalledTimes(2);
  expect(onStart).not.toHaveBeenCalled();
  await second.unmount();

  server.hasSignal = true;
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
