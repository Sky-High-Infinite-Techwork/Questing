// Runs the Quests tab on a real database and outbox, with a stand-in server.
import { NavigationContainer } from "@react-navigation/native";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import { Directory } from "expo-file-system";
import { useState } from "react";

import { openReads, type Reads } from "../../data/open-reads";
import { ReadsContext } from "../../data/use-read";
import { createFakeServer, type FakeServer, refusal } from "../../outbox/fake-server";
import { openOutbox, type Outbox } from "../../outbox/outbox";
import { OutboxProvider } from "../../outbox/use-outbox";
import { type Database, openDatabase } from "../../store/database";
import { newFolder } from "../../store/fake-sqlite";
import { steps } from "../../store/tables";
import { show } from "../../ui/testing";
import { ToastProvider } from "../../ui/toast";
import { Quests, type Side } from "./quests";

jest.mock("../../outbox/while-closed", () => ({ wakeWhileWaiting: () => jest.fn() }));
jest.mock("expo-network", () => ({ addNetworkStateListener: () => ({ remove: jest.fn() }) }));
jest.mock("expo-sqlite", () => jest.requireActual<object>("../../store/fake-sqlite"));
jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);
jest.mock("expo-file-system", () => jest.requireActual<object>("../../store/fake-files"));
jest.mock("expo-crypto", () => {
  const { randomUUID } = jest.requireActual<{ randomUUID: () => string }>("node:crypto");
  return { randomUUID };
});

const HOUR = 3_600_000;
const inHours = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString();
const idOf = (n: number) => `${String(n).padStart(8, "0")}-1111-4111-8111-111111111111`;

const card = (n: number, change: object = {}) => ({
  questId: idOf(n),
  kind: "paid",
  status: "open",
  title: `Quest ${String(n)}`,
  jobType: "Fencing",
  pay: { cents: 12_000, unit: "job" },
  startsAt: inHours(48),
  endsAt: inHours(50),
  town: "Casper",
  hiringMode: "apply",
  repeats: null,
  audience: "everyone",
  publicAt: null,
  pickedFirstName: null,
  waitingOffers: 0,
  hiredFirstName: null,
  hiredPay: null,
  ...change,
});

type Posts = Record<string, { posts: object[]; nextCursor: string | null } | "broken">;

let database: Database;
let server: FakeServer;
let outbox: Outbox;
let reads: Reads;
/** What the server has, by list, or by cursor for a later page. */
let posts: Posts;
let isIdVerified: boolean;

const links = {
  onFindWork: jest.fn(),
  onPostQuest: jest.fn(),
  onOpenPost: jest.fn(),
  onPickTime: jest.fn(),
  onPostAgain: jest.fn(),
  onChangeWaiting: jest.fn(),
  onVerifyId: jest.fn(),
};

/** Answers the reads by what they ask for. Everything else goes to the stand-in server. */
function answer(url: string, options: RequestInit & { headers?: Record<string, string> }) {
  const name = url.replace(`${server.address}/actions/`, "");
  if (!server.hasSignal) throw new TypeError("Network request failed");
  if (name === "loadMyAccount") {
    const data = {
      accountId: idOf(99),
      firstName: "Pat",
      town: "Casper",
      findsWork: true,
      postsQuests: true,
      isIdVerified,
    };
    return Promise.resolve(Response.json({ ok: true, data }));
  }
  if (name !== "listMyPosts") return server.fetch(url, options);
  const input = JSON.parse(options.body as string) as Record<string, string | null>;
  const page = posts[input.cursor ?? input.show ?? ""];
  return Promise.resolve(
    Response.json(
      page === "broken" || !page ? refusal("server_error", "It broke.") : { ok: true, data: page },
    ),
  );
}

beforeEach(async () => {
  posts = {
    active: { posts: [], nextCursor: null },
    finished: { posts: [], nextCursor: null },
  };
  isIdVerified = true;
  server = createFakeServer();
  jest
    .spyOn(globalThis, "fetch")
    .mockImplementation(((url: string, options: RequestInit) =>
      Promise.resolve().then(() => answer(url, options as never))) as typeof fetch);
  database = await openDatabase(newFolder(), "ab".repeat(32), steps);
  const store = { accountId: "pat", read: database.read, write: database.write };
  const signIn = { accountId: "pat", token: "pat-token" };
  const ends = { onSignInEnded: jest.fn(), onUpdateNeeded: jest.fn() };
  reads = openReads({ store, signIn, serverUrl: server.address, ...ends });
  outbox = await openOutbox({
    store: { ...store, folder: new Directory(newFolder()) },
    signIn,
    serverUrl: server.address,
    refresh: reads.refresh,
    ...ends,
  });
});

afterEach(async () => {
  outbox.close();
  reads.close();
  await database.close();
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

function Tab({ first }: { first: Side }) {
  const [side, setSide] = useState(first);
  return <Quests side={side} onSide={setSide} endSpace={0} isPaused={false} {...links} />;
}

const open = (first: Side = "posted") =>
  show(
    <NavigationContainer>
      <ToastProvider>
        <ReadsContext value={reads}>
          <OutboxProvider outbox={outbox}>
            <Tab first={first} />
          </OutboxProvider>
        </ReadsContext>
      </ToastProvider>
    </NavigationContainer>,
  );

const post = (title = "Stack my firewood", key = idOf(50)) =>
  act(() =>
    outbox.enqueue(
      "postQuest",
      {
        postKey: key,
        fromExtraWorkId: null,
        quest: {
          title,
          description: "Two cords by the shed.",
          jobType: "Firewood",
          kind: "paid",
          payCents: 8000,
          payUnit: "job",
          startsAt: inHours(48),
          endsAt: inHours(50),
          place: {
            address: "1 Elm Street",
            town: "Casper",
            state: "WY",
            latitude: 42.8,
            longitude: -106.3,
          },
          hiring: { mode: "apply", counterOffersAllowed: true },
          audience: { kind: "everyone" },
          repeats: null,
          tools: [],
          proof: { photos: true, video: false, note: false },
          needsCheck: false,
          materials: "none",
          workerMaterialsAllowed: false,
          dontShowcase: false,
        },
      },
      { questId: null, words: { name: "your quest" }, refreshes: ["listMyPosts"] },
    ),
  );

const press = (name: string | RegExp) => fireEvent.press(screen.getByRole("button", { name }));
const sees = (words: string | RegExp) => screen.findByText(words);

test("Working has nothing yet and points to the map, and Posted is one tap away", async () => {
  posts.active = { posts: [card(1)], nextCursor: null };
  await open("working");
  expect(
    screen.getByText("Nothing booked yet. Accept a quest and it shows up here."),
  ).toBeOnTheScreen();
  await press("Find work on the map");
  expect(links.onFindWork).toHaveBeenCalled();
  await fireEvent.press(screen.getByRole("tab", { name: "Posted" }));
  expect(await sees("Quest 1")).toBeOnTheScreen();
  expect(screen.getByRole("tab", { name: "Posted" })).toBeSelected();
});

test("someone who never posted is shown how to start", async () => {
  await open();
  expect(await sees("You haven’t posted a quest yet.")).toBeOnTheScreen();
  for (const button of screen.getAllByRole("button", { name: "Post a quest" })) {
    await fireEvent.press(button);
  }
  expect(links.onPostQuest).toHaveBeenCalledTimes(2);
});

test("live posts come first, then the finished ones, and each opens its post", async () => {
  posts.active = {
    posts: [card(1), card(2, { startsAt: inHours(-3), endsAt: inHours(-1) })],
    nextCursor: null,
  };
  posts.finished = {
    posts: [card(3, { status: "done", hiredFirstName: "Maya" }), card(4, { status: "canceled" })],
    nextCursor: null,
  };
  await open();
  expect(await sees("Live · no offers yet")).toBeOnTheScreen();
  expect(await sees("Done")).toBeOnTheScreen();
  expect(screen.getByText("You pay when you confirm the work is done.")).toBeOnTheScreen();

  await press(/^Open Quest 1\./);
  await press(/^Open Quest 3\. Done\. Maya/);
  await press(/^Open Quest 4\. .*Canceled/);
  expect(links.onOpenPost.mock.calls).toEqual([[idOf(1)], [idOf(3)], [idOf(4)]]);
  await press("Pick a new time for Quest 2");
  expect(links.onPickTime).toHaveBeenCalledWith(idOf(2));
  expect(links.onOpenPost).toHaveBeenCalledTimes(3);
});

test("a post that ended with nobody booked says why, and can be posted again", async () => {
  const ended = (n: number, endedBecause: string | null) =>
    card(n, { status: "canceled", endedBecause });
  posts.finished = {
    posts: [
      ended(1, "expired"),
      ended(2, "job_passed"),
      ended(3, "account_closed"),
      ended(4, null),
      card(5, { status: "done", hiredFirstName: "Maya" }),
    ],
    nextCursor: null,
  };
  await open();
  expect(await sees("Expired. Nobody was booked in 30 days.")).toBeOnTheScreen();
  expect(screen.getByText("Expired. The day passed and nobody was booked.")).toBeOnTheScreen();
  expect(screen.getAllByText(/ · Canceled$/)).toHaveLength(2);
  expect(screen.getAllByText("Post again")).toHaveLength(3);
  await press("Post Quest 2 again");
  expect(links.onPostAgain).toHaveBeenCalledWith(idOf(2));
  expect(links.onOpenPost).not.toHaveBeenCalled();
});

test("a long list comes a page at a time, and a page that fails can be tried again", async () => {
  posts.active = { posts: [card(1)], nextCursor: "next" };
  posts.next = "broken";
  await open();
  await sees("Quest 1");
  await press("Show more");
  expect(await sees("Couldn’t load the rest of your quests.")).toBeOnTheScreen();
  expect(screen.getByText("Quest 1")).toBeOnTheScreen();
  posts.next = { posts: [card(2)], nextCursor: null };
  await press("Try again");
  expect(await sees("Quest 2")).toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
});

test("a first load that fails says so once, and a pull tries again", async () => {
  posts = { active: "broken", finished: "broken" };
  await open();
  expect(await sees("Couldn’t load your quests.")).toBeOnTheScreen();
  posts = {
    active: { posts: [card(1)], nextCursor: null },
    finished: { posts: [], nextCursor: null },
  };
  const { refreshControl } = screen.getByTestId("quests").props as {
    refreshControl: { props: { onRefresh: () => void } };
  };
  await act(() => {
    refreshControl.props.onRefresh();
  });
  expect(await sees("Quest 1")).toBeOnTheScreen();
  expect(screen.queryByText("Couldn’t load your quests.")).toBeNull();
});

test("with no signal the saved posts stay, under a line that says so", async () => {
  posts.active = { posts: [card(1)], nextCursor: null };
  const { unmount } = await open();
  await sees("Quest 1");
  await waitFor(() => {
    expect(screen.queryByText("Updating.")).toBeNull();
  });
  await unmount();
  server.hasSignal = false;
  await open();
  expect(await sees("Quest 1")).toBeOnTheScreen();
  expect(await sees("No signal. We’ll try again when you’re back online.")).toBeOnTheScreen();
});

test("a post made with no signal waits on top, and can be changed", async () => {
  posts.active = { posts: [card(1)], nextCursor: null };
  await open();
  await sees("Quest 1");
  server.hasSignal = false;
  await post();
  expect(await sees("Waiting to send.")).toBeOnTheScreen();
  const titles = screen.getAllByText(/^(Stack my firewood|Quest 1)$/);
  expect(titles[0]).toHaveTextContent("Stack my firewood");

  await press("Change or delete Stack my firewood");
  expect(
    screen.getByText("Waiting to send. It posts by itself when you’re back online."),
  ).toBeOnTheScreen();
  await press("Change");
  expect(links.onChangeWaiting).toHaveBeenCalledWith(outbox.list()[0]?.id);
});

test("the newest waiting post is on top, and a waiting post counts as one", async () => {
  await open();
  const none = "You haven’t posted a quest yet.";
  await sees(none);
  server.hasSignal = false;
  await post("The first one", idOf(60));
  await post("The second one", idOf(61));
  const titles = await screen.findAllByText(/^The (first|second) one$/);
  expect(titles[0]).toHaveTextContent("The second one");
  expect(titles).toHaveLength(2);
  expect(screen.queryByText(none)).toBeNull();
});

test("Delete asks once, Keep it keeps it, and then it is gone", async () => {
  server.hasSignal = false;
  await post();
  await open();
  await press("Change or delete Stack my firewood");
  await press("Delete");
  expect(screen.getByText("Delete this quest?")).toBeOnTheScreen();
  expect(
    screen.getByText("Stack my firewood. It hasn’t been posted, so nobody has seen it."),
  ).toBeOnTheScreen();
  await press("Keep it");
  expect(outbox.list()).toHaveLength(1);

  await press("Change or delete Stack my firewood");
  await press("Delete");
  await press("Delete");
  expect(await sees("Deleted")).toBeOnTheScreen();
  expect(outbox.list()).toHaveLength(0);
});

test("one that may have gone through can't be changed or deleted until we know", async () => {
  server.losesAnswers = true;
  await post();
  await open();
  expect(await sees("We’re checking if this went through.")).toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: /^Change or delete/ })).toBeNull();
  await press(/^Open Stack my firewood/);
  expect(screen.getByRole("button", { name: "Change" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Delete" })).toBeDisabled();
});

test("a refused one gives the reason, and can be fixed, tried again or deleted", async () => {
  server.says(refusal("starts_in_past", "The start time passed. Pick a new time."));
  await post();
  await open();
  expect(await sees("That didn’t send. The start time passed. Pick a new time.")).toBeOnTheScreen();
  await press("Fix, Stack my firewood");
  expect(links.onChangeWaiting).toHaveBeenCalledTimes(1);
  await press("Delete, Stack my firewood");
  expect(screen.getByText("Delete this quest?")).toBeOnTheScreen();
  await press("Keep it");

  posts.active = { posts: [card(7)], nextCursor: null };
  server.says({ ok: true, data: { questId: idOf(7), status: "open" } });
  await press("Try again, Stack my firewood");
  expect(await sees("Quest 7")).toBeOnTheScreen();
  await waitFor(() => {
    expect(screen.queryByText("Stack my firewood")).toBeNull();
  });
});

test("one refused for a missing ID check leads to the check", async () => {
  isIdVerified = false;
  server.says(refusal("id_not_verified", "Verify your ID first."));
  await post();
  await open();
  await waitFor(() => {
    expect(screen.getByRole("button", { name: "Verify ID" })).toBeOnTheScreen();
  });
  expect(screen.queryByRole("button", { name: /^Fix,/ })).toBeNull();
  await press("Verify ID");
  expect(links.onVerifyId).toHaveBeenCalled();
});

test("a post an older app saved still has a name, and can be deleted", async () => {
  server.hasSignal = false;
  await act(() =>
    outbox.enqueue("postQuest", { postKey: idOf(51) } as never, {
      questId: null,
      words: { name: "your quest" },
      refreshes: [],
    }),
  );
  await open();
  expect(screen.getByText("Your quest")).toBeOnTheScreen();
  await press("Change or delete Your quest");
  expect(screen.getByRole("button", { name: "Delete" })).toBeEnabled();
});
