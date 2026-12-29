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

const links = {
  onFindWork: jest.fn(),
  onPostQuest: jest.fn(),
};

/** Answers the reads by what they ask for. Everything else goes to the stand-in server. */
function answer(url: string, options: RequestInit & { headers?: Record<string, string> }) {
  const name = url.replace(`${server.address}/actions/`, "");
  if (!server.hasSignal) throw new TypeError("Network request failed");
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
  return <Quests side={side} onSide={setSide} endSpace={0} {...links} />;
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

const press = (name: string | RegExp) => fireEvent.press(screen.getByRole("button", { name }));
const payLine = "You pay when you confirm the work is done.";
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
  expect(await sees(payLine)).toBeOnTheScreen();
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
  expect(await sees(payLine)).toBeOnTheScreen();
  expect(screen.queryByText("Couldn’t load your quests.")).toBeNull();
});

test("with no signal the saved posts stay, under a line that says so", async () => {
  posts.active = { posts: [card(1)], nextCursor: null };
  const { unmount } = await open();
  await sees(payLine);
  await waitFor(() => {
    expect(screen.queryByText("Updating.")).toBeNull();
  });
  await unmount();
  server.hasSignal = false;
  await open();
  expect(await sees(payLine)).toBeOnTheScreen();
  expect(await sees("No signal. We’ll try again when you’re back online.")).toBeOnTheScreen();
});
