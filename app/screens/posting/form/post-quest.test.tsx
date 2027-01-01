// Posting, fixing a post that hasn't gone out, and editing one that is up, with an outbox, saved
// answers and a server that a test sets.
import type { QuestDetails } from "@questing/shared/actions/posting";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";

import type { Send } from "../../../actions/send";
import type { Reads } from "../../../data/open-reads";
import { ReadsContext } from "../../../data/use-read";
import type { Outbox } from "../../../outbox/outbox";
import type { Waiting } from "../../../outbox/states";
import { SendContext } from "../../../outbox/use-action";
import { OutboxProvider } from "../../../outbox/use-outbox";
import { createPeopleStore, type Store } from "../../../store/people-store";
import { StoreContext } from "../../../store/use-kept";
import { ThemeProvider } from "../../../theme/theme";
import { ToastProvider } from "../../../ui/toast";
import { words } from "../../../ui/words";
import { newDraft, newPostDraft } from "./draft";
import type { ExtraJob } from "./extra-job-facts";
import { EditQuest } from "./edit-quest";
import { jobDays } from "./job-days";
import { lockWords } from "./locks";
import { againDraft, PostAgain } from "./post-again";
import { PostQuest } from "./post-quest";
import { fromQuest } from "./to-quest";

jest.mock("../../../flags/use-feature", () => ({ useFeature: () => false }));
jest.mock("../../../outbox/while-closed", () => ({ wakeWhileWaiting: () => jest.fn() }));
jest.mock("expo-network", () => ({ addNetworkStateListener: () => ({ remove: jest.fn() }) }));
jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);
jest.mock("expo-crypto", () => jest.requireActual<object>("../../../store/fake-crypto"));
jest.mock("expo-sqlite", () => jest.requireActual<object>("../../../store/fake-sqlite"));
jest.mock("expo-file-system", () => jest.requireActual<object>("../../../store/fake-files"));
jest.mock("expo-secure-store", () =>
  jest.requireActual<object>("../../../store/fake-secure-store"),
);
jest.mock("@react-navigation/native", () => ({ useIsFocused: () => true }));

const HOUR = 3_600_000;
const postKey = "11111111-1111-4111-8111-111111111111";
const questId = "22222222-2222-4222-8222-222222222222";
/** Two days out, on the half hour, as the form makes them. */
const day = Math.ceil(Date.now() / (24 * HOUR)) * 24 * HOUR + 2 * 24 * HOUR;
const quest: QuestDetails = {
  title: "Stack my firewood",
  description: "Two cords by the shed.",
  jobType: "Firewood",
  kind: "paid",
  payCents: 8000,
  payUnit: "job",
  startsAt: new Date(day + 17 * HOUR).toISOString(),
  endsAt: new Date(day + 19 * HOUR).toISOString(),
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
const draftOf = (from: QuestDetails) => {
  const draft = fromQuest(from, { postKey, extraWorkId: null });
  if (!draft) throw new Error("It should open.");
  return draft;
};

const people = createPeopleStore(() => Promise.resolve(0));
let store: Store;
let opens = 0;
let noSignal = false;
let account: object;
let waiting: readonly Waiting[] = [];
const listeners = new Set<() => void>();

const enqueue = jest.fn<ReturnType<Outbox["enqueue"]>, unknown[]>();
const change = jest.fn<ReturnType<Outbox["change"]>, unknown[]>();
const outbox = {
  list: () => waiting,
  subscribe: (onChange: () => void) => {
    listeners.add(onChange);
    return () => listeners.delete(onChange);
  },
  hasNoSignal: () => noSignal,
  tryNow: () => undefined,
  enqueue,
  change,
} as unknown as Outbox;

const refresh = jest.fn(() => Promise.resolve());
const opening = { status: "opening" };
let myPost: object = opening;
const reads = {
  look: (name: string) => (name === "loadMyAccount" ? account : myPost),
  watch: () => () => undefined,
  load: () => Promise.resolve(),
  refresh,
} as unknown as Reads;
const send = jest.fn<Promise<object>, unknown[]>();

const onClose = jest.fn();
const onPosted = jest.fn();
const onVerifyId = jest.fn();

/** One waiting post, standing where a test says. */
function stands(
  state: Waiting["state"],
  input: unknown = { postKey, fromExtraWorkId: null, quest },
) {
  const since = new Date();
  waiting = [
    {
      id: 7,
      action: "postQuest",
      input,
      questId: null,
      words: { name: "your quest" },
      since,
      state,
    },
  ];
  for (const tell of listeners) tell();
}

function signedIn(isIdVerified = true) {
  const data = { accountId: store.accountId, isIdVerified, standing: "fine" };
  account = { status: "ready", data, update: noSignal ? "noSignal" : null };
}

beforeEach(async () => {
  jest.clearAllMocks();
  for (const mock of [enqueue, change, send]) mock.mockReset();
  noSignal = false;
  waiting = [];
  listeners.clear();
  const opened = await people.open(`pat-${String(++opens)}`);
  if (!opened.ok) throw new Error(opened.why);
  store = opened.store;
  signedIn();
});
afterEach(async () => {
  jest.useRealTimers();
  await people.lock();
});

const around = (children: ReactNode) => (
  <ThemeProvider>
    <SafeAreaProvider>
      <ToastProvider>
        <StoreContext value={store}>
          <SendContext value={send as unknown as Send}>
            <ReadsContext value={reads}>
              <OutboxProvider outbox={outbox}>{children}</OutboxProvider>
            </ReadsContext>
          </SendContext>
        </StoreContext>
      </ToastProvider>
    </SafeAreaProvider>
  </ThemeProvider>
);
const screenFor = (outboxId?: number, extraWork?: ExtraJob) =>
  around(
    <PostQuest
      outboxId={outboxId}
      extraWork={extraWork}
      account={null}
      onClose={onClose}
      onPosted={onPosted}
      onVerifyId={onVerifyId}
    />,
  );

const tap = (name: string) => fireEvent.press(screen.getByRole("button", { name }));
async function toReview() {
  await tap("Continue");
  await tap("Continue");
}
async function withDraft() {
  await newPostDraft(store).save(draftOf(quest));
  await render(screenFor());
  await screen.findByDisplayValue("Stack my firewood");
}

test("a post goes to the outbox, the draft goes, and the next screen opens after the first try", async () => {
  enqueue.mockImplementationOnce(() => {
    stands({ at: "sending" });
    return Promise.resolve({ ok: true, id: 7 });
  });
  await withDraft();
  await toReview();
  await tap("Post quest");
  expect(enqueue).toHaveBeenCalledWith(
    "postQuest",
    { postKey, quest, fromExtraWorkId: null },
    { questId: null, words: { name: "your quest" }, refreshes: ["listMyPosts"] },
  );
  expect(await newPostDraft(store).load()).toBeNull();
  expect(onPosted).not.toHaveBeenCalled();
  await act(() => {
    stands({ at: "sent" });
  });
  expect(onPosted).toHaveBeenCalledWith({ outboxId: 7, quest, names: [] });
});

describe("extra work a worker said no to", () => {
  const extra: ExtraJob = {
    extraWorkId: "55555555-5555-4555-8555-555555555555",
    description: "Stack the kindling by the firewood",
    addedPayCents: 2000,
    kind: "paid",
    jobType: "Firewood",
    place: quest.place,
  };

  test("is posted as its own quest, and the post it came from is read again", async () => {
    enqueue.mockResolvedValue({ ok: true, id: 7 });
    await render(screenFor(undefined, extra));
    await screen.findByDisplayValue(extra.description);
    await toReview();
    await tap("Post quest");
    expect(enqueue).toHaveBeenCalledWith(
      "postQuest",
      expect.objectContaining({ fromExtraWorkId: extra.extraWorkId }),
      expect.objectContaining({ refreshes: ["listMyPosts", "loadMyPost"] }),
    );
  });

  test("opened again, the one they had started is still there, with no question", async () => {
    await newPostDraft(store).save({
      ...draftOf(quest),
      extraWorkId: extra.extraWorkId,
      title: "Changed by hand",
    });
    await render(screenFor(undefined, extra));
    expect(await screen.findByDisplayValue("Changed by hand")).toBeVisible();
  });
});

describe("a quest that ended, posted again", () => {
  const now = new Date();
  const ready = (title = quest.title) => ({
    status: "ready",
    data: { quest: { ...quest, title } },
    update: null,
  });
  const again = () =>
    around(
      <PostAgain questId={questId} onClose={onClose}>
        {(draft) => (
          <PostQuest
            again={draft}
            account={null}
            onClose={onClose}
            onPosted={onPosted}
            onVerifyId={onVerifyId}
          />
        )}
      </PostAgain>,
    );
  afterEach(() => {
    myPost = opening;
  });

  test("everything is copied, for tomorrow at the same hours, as a new post", () => {
    const { postKey: newKey, ...copied } = againDraft(quest, now) ?? {};
    const { postKey: oldKey, ...before } = draftOf(quest);
    expect(copied).toEqual({ ...before, day: jobDays(now).tomorrow });
    expect(newKey).not.toBe(oldKey);
  });

  test("it goes out as its own post", async () => {
    enqueue.mockResolvedValue({ ok: true, id: 7 });
    myPost = ready();
    await render(again());
    await screen.findByDisplayValue(quest.title);
    await toReview();
    await tap("Post quest");
    expect(enqueue).toHaveBeenCalledWith(
      "postQuest",
      expect.objectContaining({ fromExtraWorkId: null }),
      expect.objectContaining({ questId: null }),
    );
  });

  test("a newer copy from the server doesn't change what is on the form", async () => {
    myPost = ready();
    const view = await render(again());
    await screen.findByDisplayValue(quest.title);
    myPost = ready("Something newer");
    await view.rerender(again());
    expect(screen.getByDisplayValue(quest.title)).toBeVisible();
  });

  test("an unfinished quest is asked about first", async () => {
    await newPostDraft(store).save({ ...draftOf(quest), title: "Half done" });
    myPost = ready();
    await render(again());
    expect(await screen.findByText("You have an unfinished quest.")).toBeVisible();
  });

  test.each([
    ["loading", { status: "loading" }, "Loading your post"],
    ["no signal", { status: "failed", why: "noSignal" }, words.needsSignal],
    ["a failure", { status: "failed", why: "failed" }, /your post/],
    ["a quest that is gone", { status: "gone", message: "x" }, "This quest is no longer up."],
  ])("%s has its own words, and Close works", async (_, state, line) => {
    myPost = state;
    await render(again());
    expect(
      screen.queryAllByText(line).length + screen.queryAllByLabelText(line).length,
    ).toBeGreaterThan(0);
    await tap("Close");
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

test("with no signal it is safe on the phone, and the next screen opens at once", async () => {
  noSignal = true;
  signedIn();
  enqueue.mockImplementationOnce(() => {
    stands({ at: "waiting" });
    return Promise.resolve({ ok: true, id: 7 });
  });
  await withDraft();
  await toReview();
  await tap("Post quest");
  expect(onPosted).toHaveBeenCalledTimes(1);
});

test("a slow signal holds the next screen for 8 seconds at most, and never after they left", async () => {
  enqueue.mockImplementation(() => {
    stands({ at: "sending" });
    return Promise.resolve({ ok: true, id: 7 });
  });
  await withDraft();
  await toReview();
  jest.useFakeTimers();
  await tap("Post quest");
  await act(() => jest.advanceTimersByTimeAsync(7_900));
  expect(onPosted).not.toHaveBeenCalled();
  await act(() => jest.advanceTimersByTimeAsync(200));
  expect(onPosted).toHaveBeenCalledTimes(1);
  jest.useRealTimers();
  await screen.unmount();

  await withDraft();
  await toReview();
  jest.useFakeTimers();
  await tap("Post quest");
  await screen.unmount();
  await jest.advanceTimersByTimeAsync(9_000);
  expect(onPosted).toHaveBeenCalledTimes(1);
});

test.each([
  ["full", words.phoneFull],
  ["failed", words.sendFailed],
] as const)(
  "when the phone can't save it (%s), they hear why and keep the draft",
  async (why, said) => {
    enqueue.mockResolvedValueOnce({ ok: false, why });
    await withDraft();
    await toReview();
    await tap("Post quest");
    expect(screen.getByText(said)).toBeVisible();
    expect(screen.getByRole("button", { name: "Post quest" })).toBeEnabled();
    expect(await newPostDraft(store).load()).toMatchObject({ postKey });
    expect(onPosted).not.toHaveBeenCalled();
  },
);

test("without the ID check, Post asks for it first", async () => {
  signedIn(false);
  await withDraft();
  await toReview();
  await tap("Post quest");
  expect(onVerifyId).toHaveBeenCalledTimes(1);
  expect(enqueue).not.toHaveBeenCalled();
});

test("fixing a refused post keeps its key and place in line, and leaves an unfinished draft alone", async () => {
  const unfinished = { ...newDraft(new Date()), title: "Half a fence" };
  await newPostDraft(store).save(unfinished);
  stands({ at: "refused", reason: "That start time has passed. Pick a new one." });
  change.mockResolvedValueOnce("saved");
  await render(screenFor(7));
  await fireEvent.changeText(
    await screen.findByDisplayValue("Stack my firewood"),
    "Stack two cords",
  );
  await toReview();
  await tap("Post quest");
  const fixed = { ...quest, title: "Stack two cords" };
  expect(change).toHaveBeenCalledWith(7, "postQuest", {
    postKey,
    quest: fixed,
    fromExtraWorkId: null,
  });
  expect(enqueue).not.toHaveBeenCalled();
  expect(onPosted).toHaveBeenCalledWith({ outboxId: 7, quest: fixed, names: [] });
  expect(await newPostDraft(store).load()).toEqual(unfinished);
});

test("a fix that comes too late says so and closes", async () => {
  stands({ at: "waiting" });
  change.mockResolvedValueOnce("too late");
  await render(screenFor(7));
  await screen.findByDisplayValue("Stack my firewood");
  await toReview();
  await tap("Post quest");
  expect(screen.getByText(words.alreadySent)).toBeOnTheScreen();
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(onPosted).not.toHaveBeenCalled();
});

test("a post on its way opens for changes only if it comes back", async () => {
  stands({ at: "unsure" });
  await render(screenFor(7));
  expect(screen.getByText(words.checking)).toBeVisible();
  await act(() => {
    stands({ at: "refused", reason: "No." });
  });
  expect(await screen.findByDisplayValue("Stack my firewood")).toBeVisible();
  // A try in the background must not take the form away.
  await act(() => {
    stands({ at: "sending" });
  });
  expect(screen.getByDisplayValue("Stack my firewood")).toBeVisible();
});

test.each<[string, () => void, string]>([
  [
    "already went through",
    () => {
      stands({ at: "sent" });
    },
    words.alreadySent,
  ],
  ["is gone", () => undefined, words.alreadySent],
  [
    "can't be read",
    () => {
      stands({ at: "waiting" }, { quest: "?" });
    },
    words.actionFailed,
  ],
])("a waiting post that %s says so, with a way out", async (_name, set, said) => {
  set();
  await render(screenFor(7));
  expect(screen.getByText(said)).toBeVisible();
  await tap("Close");
  expect(onClose).toHaveBeenCalledTimes(1);
});

describe("editing a quest that is up", () => {
  async function edit(hasOffers = false) {
    await render(
      around(<EditQuest questId={questId} quest={quest} hasOffers={hasOffers} onClose={onClose} />),
    );
    await fireEvent.changeText(
      await screen.findByDisplayValue("Stack my firewood"),
      "Stack two cords",
    );
  }

  test("saves every answer, says so, closes, and loads the quest again", async () => {
    send.mockResolvedValueOnce({ ok: true, data: {} });
    await edit();
    await toReview();
    await tap("Save changes");
    expect(send).toHaveBeenCalledWith(
      "editQuest",
      { questId, quest: { ...quest, title: "Stack two cords" } },
      expect.anything(),
    );
    expect(screen.getByText("Changes saved")).toBeOnTheScreen();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledWith(["loadMyPost", "listMyPosts", "loadQuest"]);
  });

  test.each([
    ["no_signal", "No signal.", words.actionFailed, 0],
    ["already_hired", "You already picked someone.", "You already picked someone.", 1],
  ])("after %s the typed changes stay", async (code, message, said, refreshes) => {
    send.mockResolvedValueOnce({ ok: false, code, message });
    await edit();
    await toReview();
    await tap("Save changes");
    expect(screen.getByText(said)).toBeVisible();
    expect(refresh).toHaveBeenCalledTimes(refreshes);
    expect(onClose).not.toHaveBeenCalled();
    await tap("Back");
    await tap("Back");
    expect(screen.getByDisplayValue("Stack two cords")).toBeVisible();
  });

  test("what people offered on is locked and says why", async () => {
    await edit(true);
    await tap("By the hour");
    expect(screen.getByText(lockWords.offers)).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "By the hour" })).not.toBeSelected();
  });

  test("an offer that came in while they edited turns the locks on", async () => {
    send.mockResolvedValueOnce({ ok: false, code: "offers_waiting", message: "Someone offered." });
    await edit();
    await tap("By the hour");
    await toReview();
    await tap("Save changes");
    expect(screen.getByText("Someone offered.")).toBeVisible();
    await tap("Back");
    await tap("Back");
    expect(screen.getByRole("button", { name: "By the hour" })).not.toBeSelected();
    expect(screen.getByDisplayValue("Stack two cords")).toBeVisible();
  });
});
