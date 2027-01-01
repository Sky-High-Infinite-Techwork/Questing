// Opens the Quests tab in the app's frame, with saved answers and an outbox that a test sets.
import type { QuestDetails } from "@questing/shared/actions/posting";
import { type NavigationProp, useNavigation } from "@react-navigation/native";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { useEffect } from "react";
import { BackHandler, Pressable } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import type { Reads } from "../data/open-reads";
import { ReadsContext } from "../data/use-read";
import type { Outbox } from "../outbox/outbox";
import { SendContext } from "../outbox/use-action";
import { OutboxProvider } from "../outbox/use-outbox";
import { ThemeProvider } from "../theme/theme";
import { ToastProvider } from "../ui/toast";
import type { Store } from "../store/people-store";
import { StoreContext } from "../store/use-kept";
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
// A stand-in Home opens the posted screen at once. The form that leads there has its own tests.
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
/** Booked, and the worker said no to the extra work. */
const booked = {
  status: "ready",
  update: null,
  data: {
    questId,
    status: "booked",
    quest,
    picked: [],
    waitingOffers: 0,
    hired: { workerId: questId, firstName: "Maya" },
    hiredPay: { cents: 8000, unit: "job" },
    extraWork: [
      {
        extraWorkId: "55555555-5555-4555-8555-555555555555",
        description: "Stack the kindling",
        addedPayCents: 2000,
        status: "denied",
      },
    ],
  },
};
let myPost: object = booked;
const standingAs = (standing: string) => ({
  status: "ready",
  data: { standing },
  update: "noSignal",
});
let account = standingAs("fine");
const reads = {
  look: (name: string, input: string) => {
    if (name === "loadMyAccount") return account;
    if (name === "loadMyPost") return myPost;
    return input.includes("active") ? saved : opening;
  },
  watch: () => () => undefined,
  load: () => Promise.resolve(),
  refresh: () => Promise.resolve(),
} as unknown as Reads;
// Nothing is kept on this phone yet.
const store = {
  accountId: "pat",
  read: () => Promise.resolve([]),
  write: () => Promise.resolve(),
} as unknown as Store;
const waiting = [refused];
const outbox = {
  list: () => waiting,
  subscribe: () => () => undefined,
  hasNoSignal: () => false,
  tryNow: () => undefined,
} as unknown as Outbox;

beforeEach(async () => {
  jest.useFakeTimers();
  account = standingAs("fine");
  await render(
    <ThemeProvider>
      <SafeAreaProvider>
        <ToastProvider>
          <ReadsContext value={reads}>
            <OutboxProvider outbox={outbox}>
              <StoreContext value={store}>
                <SendContext value={jest.fn()}>
                  <Shell />
                </SendContext>
              </StoreContext>
            </OutboxProvider>
          </ReadsContext>
        </ToastProvider>
      </SafeAreaProvider>
    </ThemeProvider>,
  );
  await settle();
});

afterEach(() => {
  jest.restoreAllMocks();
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

test("Post as a new quest opens the form with the extra work", async () => {
  await openPosted();
  await press("button", /^Open Mend a fence/);
  expect(screen.getByRole("header", { name: "Your post" })).toBeVisible();
  await press("button", "Post as a new quest");
  expect(top().name).toBe("PostQuest");
  expect(screen.getByDisplayValue("Stack the kindling")).toBeVisible();
  await press("button", "Close");
  expect(top().name).toBe("YourPost");
  await press("button", "Back");
  expect(screen.getByRole("tab", { name: "Posted" })).toBeSelected();
});

test("the form takes Android's back button, except while the ID check covers it", async () => {
  const listening = new Set<() => unknown>();
  jest.spyOn(BackHandler, "addEventListener").mockImplementation((_event, onPress) => {
    const press = onPress as () => unknown;
    listening.add(press);
    return { remove: () => listening.delete(press) };
  });
  await openPosted();
  await press("button", "Post a quest");
  expect(listening.size).toBe(1);

  await act(() => {
    stack.navigate("VerifyId");
  });
  await settle();
  expect(top().name).toBe("VerifyId");
  expect(listening.size).toBe(0);

  await act(() => {
    stack.goBack();
  });
  await settle();
  const [pressBack] = listening;
  await act(() => {
    expect(pressBack?.()).toBe(true);
  });
  await settle();
  expect(top().name).toBe("Tabs");
});

test("a quest that expired opens the form with its answers", async () => {
  // The form only takes times on the quarter hour.
  const times = { startsAt: "2026-08-20T16:00:00.000Z", endsAt: "2026-08-20T18:00:00.000Z" };
  const ended = { status: "canceled", endedBecause: "expired", quest: { ...quest, ...times } };
  myPost = { ...booked, data: { ...booked.data, ...ended } };
  await openPosted();
  await press("button", /^Open Mend a fence/);
  await press("button", "Post it again");
  expect(top()).toEqual({ name: "PostQuest", params: { againId: questId } });
  expect(screen.getByDisplayValue(quest.title)).toBeVisible();
  myPost = booked;
});

test("a paused person sees why instead of the form, also with no signal", async () => {
  await openPosted();
  account = standingAs("paused");
  await press("button", "Post a quest");
  expect(screen.getByTestId("account page")).toBeVisible();
  expect(screen.queryByLabelText("Step 1 of 3, Details")).toBeNull();
  await press("button", "Close");
  expect(screen.getByRole("tab", { name: "Posted" })).toBeSelected();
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
