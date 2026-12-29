// Runs the screen after posting on a real database and outbox, with a stand-in server.
import type { QuestDetails } from "@questing/shared/actions/posting";
import { act, fireEvent, screen } from "@testing-library/react-native";
import { Directory } from "expo-file-system";

import { createFakeServer, type FakeServer, refusal } from "../../../outbox/fake-server";
import { openOutbox, type Outbox } from "../../../outbox/outbox";
import { OutboxProvider } from "../../../outbox/use-outbox";
import { type Database, openDatabase } from "../../../store/database";
import { newFolder } from "../../../store/fake-sqlite";
import { steps } from "../../../store/tables";
import { show } from "../../../ui/testing";
import { Posted } from "./posted";

jest.mock("../../../outbox/while-closed", () => ({ wakeWhileWaiting: () => jest.fn() }));
jest.mock("expo-network", () => ({ addNetworkStateListener: () => ({ remove: jest.fn() }) }));
jest.mock("expo-sqlite", () => jest.requireActual<object>("../../../store/fake-sqlite"));
jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);
jest.mock("expo-file-system", () => jest.requireActual<object>("../../../store/fake-files"));
jest.mock("expo-crypto", () => {
  const { randomUUID } = jest.requireActual<{ randomUUID: () => string }>("node:crypto");
  return { randomUUID };
});

const HOUR = 3_600_000;
const ruth = "11111111-1111-4111-8111-111111111111";
const maya = "22222222-2222-4222-8222-222222222222";
const accepted = { ok: true, data: { questId: ruth, status: "open" } } as const;

const quest: QuestDetails = {
  title: "Stack my firewood",
  description: "Two cords by the shed.",
  jobType: "Firewood",
  kind: "paid",
  payCents: 8000,
  payUnit: "job",
  startsAt: new Date(Date.now() + 48 * HOUR).toISOString(),
  endsAt: new Date(Date.now() + 50 * HOUR).toISOString(),
  place: {
    address: "1 Elm Street",
    town: "Casper",
    state: "WY",
    latitude: 42.8,
    longitude: -106.3,
  },
  hiring: { mode: "apply", counterOffersAllowed: false },
  audience: { kind: "everyone" },
  repeats: null,
  tools: [],
  proof: { photos: true, video: false, note: false },
  idVerifiedOnly: false,
  needsCheck: false,
  materials: "none",
  workerMaterialsAllowed: false,
  dontShowcase: false,
};

let database: Database;
let server: FakeServer;
let outbox: Outbox;
const onSeeQuests = jest.fn();
const onHome = jest.fn();

beforeEach(async () => {
  server = createFakeServer();
  jest.spyOn(globalThis, "fetch").mockImplementation(server.fetch as typeof fetch);
  database = await openDatabase(newFolder(), "ab".repeat(32), steps);
  outbox = await openOutbox({
    store: {
      accountId: "pat",
      read: database.read,
      write: database.write,
      folder: new Directory(newFolder()),
    },
    signIn: { accountId: "pat", token: "pat-token" },
    serverUrl: server.address,
    refresh: () => Promise.resolve(),
    onSignInEnded: jest.fn(),
    onUpdateNeeded: jest.fn(),
  });
});

afterEach(async () => {
  outbox.close();
  await database.close();
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

async function post(change: Partial<QuestDetails> = {}, names: string[] = []) {
  const posted = { ...quest, ...change } as QuestDetails;
  const saved = await outbox.enqueue(
    "postQuest",
    { postKey: maya, fromExtraWorkId: null, quest: posted },
    { questId: null, words: { name: "your quest" }, refreshes: ["listMyPosts"] },
  );
  if (!saved.ok) throw new Error("The phone did not save it.");
  await show(
    <OutboxProvider outbox={outbox}>
      <Posted
        outboxId={saved.id}
        quest={posted}
        names={names}
        onSeeQuests={onSeeQuests}
        onHome={onHome}
      />
    </OutboxProvider>,
  );
}

const sees = async (title: string, line: string) => {
  expect(await screen.findByRole("header", { name: title })).toBeOnTheScreen();
  expect(screen.getByText(line)).toBeOnTheScreen();
};

test("a quest for everyone is live, with its day, work and pay", async () => {
  server.says(accepted);
  await post();
  await sees(
    "Your quest is live",
    "Neighbors within 25 miles can see it now. We’ll let you know the moment an offer comes in.",
  );
  expect(screen.getByText("Stack my firewood")).toBeOnTheScreen();
  expect(screen.getByText(/ · Firewood$/)).toBeOnTheScreen();
  expect(screen.getByText("$80")).toBeOnTheScreen();
  expect(screen.getByText("per job")).toBeOnTheScreen();
});

test.each([
  [1, "1-hour"],
  [24, "1-day"],
  [72, "3-day"],
  [168, "1-week"],
])("favorites first for %i hours says a %s head start", async (headStartHours, words) => {
  server.says(accepted);
  await post({ audience: { kind: "favorites_first", headStartHours, workerId: null } });
  await sees(
    "Sent to your favorites first",
    `Your favorite workers have a ${words} head start. Then neighbors within 25 miles can see it.`,
  );
});

test("one favorite is named", async () => {
  server.says(accepted);
  const audience = { kind: "favorites_first", headStartHours: 24, workerId: ruth } as const;
  await post({ audience }, ["Ruth"]);
  await sees(
    "Sent to Ruth first",
    "Ruth has a 1-day head start. Then neighbors within 25 miles can see it.",
  );
});

test.each([
  [["Ruth"], ""],
  [["Ruth", "Maya", "Sam"], " A pass goes to Maya, then Sam."],
])("a regular job for %j says who is asked", async (names, passes) => {
  server.says(accepted);
  const audience = { kind: "regulars" as const, workerIds: [ruth, maya], responseHours: 24 };
  await post({ audience, repeats: "weekly" }, names);
  await sees(
    "Ruth has been asked",
    `Ruth gets an alert before each visit and says yes or no.${passes} It only goes public if everyone passes.`,
  );
});

test("a help request shows no pay", async () => {
  server.says(accepted);
  await post({ kind: "help" });
  expect(await screen.findByText("Lend a hand")).toBeOnTheScreen();
  expect(screen.queryByText("per job")).toBeNull();
});

test("with no signal it is never called live, until it goes out", async () => {
  server.hasSignal = false;
  await post();
  await sees(
    "Waiting to send.",
    "No signal. Your quest is saved and will post when you’re back online.",
  );
  expect(screen.queryByText("Your quest is live")).toBeNull();

  server.hasSignal = true;
  server.says(accepted);
  await act(() => {
    outbox.tryNow();
  });
  expect(await screen.findByText("Your quest is live")).toBeOnTheScreen();
  expect(screen.queryByText("Waiting to send.")).toBeNull();
});

test("an answer that never came counts as waiting", async () => {
  server.losesAnswers = true;
  await post();
  expect(await screen.findByText("Waiting to send.")).toBeOnTheScreen();
});

test("one the server slipped on says it didn't send, and never blames the signal", async () => {
  server.hasSignal = false;
  // The outbox says this after five slips in a row.
  const real = outbox.list.bind(outbox);
  let failed: ReturnType<Outbox["list"]> = [];
  jest.spyOn(outbox, "list").mockImplementation(() => {
    if (failed.length === 0) failed = real().map((one) => ({ ...one, state: { at: "failed" } }));
    return failed;
  });
  await post();
  await sees("Waiting to send.", "That didn’t send. It’s still on this phone. Try again.");
  expect(screen.queryByText(/No signal/)).toBeNull();
});

test("one the server refuses while they look says why", async () => {
  server.says(refusal("starts_in_past", "The start time passed. Pick a new time."));
  await post();
  await sees("That didn’t send.", "The start time passed. Pick a new time.");
});

test("both buttons lead on", async () => {
  server.says(accepted);
  await post();
  await fireEvent.press(screen.getByRole("button", { name: "See it in Your quests" }));
  expect(onSeeQuests).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByRole("button", { name: "Back to home" }));
  expect(onHome).toHaveBeenCalledTimes(1);
});
