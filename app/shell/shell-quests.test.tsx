// Opens the Quests tab in the app's frame, with saved answers and an outbox that a test sets.
import type { QuestDetails } from "@questing/shared/actions/posting";
import { type NavigationProp, useNavigation } from "@react-navigation/native";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { useEffect } from "react";
import { Pressable } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import type { Reads } from "../data/open-reads";
import { ReadsContext } from "../data/use-read";
import type { Outbox } from "../outbox/outbox";
import { OutboxProvider } from "../outbox/use-outbox";
import { ThemeProvider } from "../theme/theme";
import { ToastProvider } from "../ui/toast";
import type { Routes } from "./routes";
import { Shell } from "./shell";

jest.mock("../outbox/while-closed", () => ({ wakeWhileWaiting: () => jest.fn() }));
jest.mock("expo-network", () => ({ addNetworkStateListener: () => ({ remove: jest.fn() }) }));
jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);
jest.mock("../session/use-sign-in", () => ({ useSignIn: () => ({ place: { at: "home" } }) }));
// The form isn't built, so a stand-in Home opens the screen the form will.
jest.mock("../screens/home/home", () => ({ Home: () => <MockHome /> }));

const HOUR = 3_600_000;
const inHours = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString();
const questId = "11111111-1111-4111-8111-111111111111";

const quest: QuestDetails = {
  title: "Stack my firewood",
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

/** Where the app is, told by the stand-in Home, which stays open under everything. */
let stack: NavigationProp<Routes>;
const top = () => {
  const { name, params } = stack.getState().routes.at(-1) ?? {};
  return { name, params };
};

function MockHome() {
  const navigation = useNavigation<NavigationProp<Routes>>();
  useEffect(() => {
    stack = navigation.getParent<NavigationProp<Routes>>();
  }, [navigation]);
  return (
    <Pressable
      accessibilityLabel="Open the posted screen"
      accessibilityRole="button"
      onPress={() => {
        navigation.navigate("QuestPosted", { outboxId: 1, quest, names: [] });
      }}
    />
  );
}

const post = {
  questId,
  kind: "paid",
  status: "open",
  title: "Mend a fence",
  jobType: "Fencing",
  pay: { cents: 12_000, unit: "job" },
  startsAt: inHours(-4),
  endsAt: inHours(-2),
  town: "Casper",
  hiringMode: "apply",
  repeats: null,
  audience: "everyone",
  publicAt: null,
  pickedFirstName: null,
  waitingOffers: 0,
  hiredFirstName: null,
  hiredPay: null,
};
const refused = {
  id: 7,
  action: "postQuest",
  input: { postKey: questId, fromExtraWorkId: null, quest },
  questId: null,
  words: { name: "your quest" },
  since: new Date(),
  state: { at: "refused", reason: "The start time passed. Pick a new time." },
};

const saved = { status: "ready", data: { posts: [post], nextCursor: null }, update: null };
const opening = { status: "opening" };
const reads = {
  look: (_name: string, input: string) => (input.includes("active") ? saved : opening),
  watch: () => () => undefined,
  load: () => Promise.resolve(),
  refresh: () => Promise.resolve(),
} as unknown as Reads;
const waiting = [refused];
const outbox = {
  list: () => waiting,
  subscribe: () => () => undefined,
  hasNoSignal: () => false,
  tryNow: () => undefined,
} as unknown as Outbox;

beforeEach(async () => {
  jest.useFakeTimers();
  await render(
    <ThemeProvider>
      <SafeAreaProvider>
        <ToastProvider>
          <ReadsContext value={reads}>
            <OutboxProvider outbox={outbox}>
              <Shell />
            </OutboxProvider>
          </ReadsContext>
        </ToastProvider>
      </SafeAreaProvider>
    </ThemeProvider>,
  );
  await settle();
});

afterEach(() => {
  jest.useRealTimers();
});

const settle = () =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(1000);
  });

const press = async (role: "button" | "tab", name: string | RegExp) => {
  await fireEvent.press(screen.getByRole(role, { name }));
  await settle();
};
const openPosted = async () => {
  await press("tab", "Quests");
  await press("tab", "Posted");
};

test("Quests opens on Working, and its button leads to the map", async () => {
  await press("tab", "Quests");
  expect(screen.getByRole("tab", { name: "Working" })).toBeSelected();
  await press("button", "Find work on the map");
  expect(screen.getByRole("tab", { name: "Map" })).toBeSelected();
});

test.each([
  [/^Open Mend a fence/, "YourPost", { questId }],
  ["Pick a new time for Mend a fence", "YourPost", { questId, pickTime: true }],
  [/^Fix Stack my firewood/, "PostQuest", { outboxId: 7 }],
  ["Post a quest", "PostQuest", undefined],
])("on Posted, %s opens the right screen", async (button, name, params) => {
  await openPosted();
  await press("button", button);
  expect(top()).toEqual({ name, params });
});

test("after posting, See it in Your quests leads to Posted, with nothing left to go back to", async () => {
  await press("button", "Open the posted screen");
  expect(top().name).toBe("QuestPosted");
  await press("button", "See it in Your quests");
  expect(screen.getByRole("tab", { name: "Posted" })).toBeSelected();
  expect(stack.getState().routes).toHaveLength(1);
});

test("after posting, Back to home leads Home, also from the Quests tab", async () => {
  await openPosted();
  await act(() => {
    stack.navigate("QuestPosted", { outboxId: 1, quest, names: [] });
  });
  await settle();
  await press("button", "Back to home");
  expect(screen.getByRole("tab", { name: "Home" })).toBeSelected();
  expect(stack.getState().routes).toHaveLength(1);
});
