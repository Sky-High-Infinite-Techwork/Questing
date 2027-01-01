// Your post by status, its edit sheet and extra work, with saved answers, an outbox and a server that
// a test sets.
import type { loadMyPost, QuestDetails } from "@questing/shared/actions/posting";
import { act, fireEvent, render, screen, userEvent, waitFor } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import type { z } from "zod";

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
import { lockWords } from "../form/locks";
import { YourPost } from "./your-post";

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

type MyPost = z.output<typeof loadMyPost.output>;
const maya = { workerId: "66666666-6666-4666-8666-666666666666", firstName: "Maya" };
const posted: MyPost = {
  questId,
  status: "open",
  quest,
  picked: [],
  waitingOffers: 0,
  hired: null,
  hiredPay: null,
  extraWork: [],
};
const booked: MyPost = {
  ...posted,
  status: "booked",
  hired: maya,
  hiredPay: { cents: 12_000, unit: "job" },
};
const extraWorkId = "55555555-5555-4555-8555-555555555555";
const extra = (status: MyPost["extraWork"][number]["status"]): MyPost["extraWork"][number] => ({
  extraWorkId,
  description: "Split the kindling",
  addedPayCents: 2000,
  status,
});

const people = createPeopleStore(() => Promise.resolve(0));
let store: Store;
let opens = 0;
let answer: object;
let waiting: readonly Waiting[] = [];
const outbox = {
  list: () => waiting,
  subscribe: () => () => undefined,
  hasNoSignal: () => false,
  tryNow: () => undefined,
} as unknown as Outbox;
const refresh = jest.fn(() => Promise.resolve());
const reads = {
  look: () => answer,
  watch: () => () => undefined,
  load: () => Promise.resolve(),
  refresh,
} as unknown as Reads;
const send = jest.fn<Promise<object>, unknown[]>();
const onBack = jest.fn();
const onPostAsNew = jest.fn();
const onPostAgain = jest.fn();

beforeEach(async () => {
  jest.clearAllMocks();
  send.mockReset();
  waiting = [];
  const opened = await people.open(`pat-${String(++opens)}`);
  if (!opened.ok) throw new Error(opened.why);
  store = opened.store;
});
afterEach(() => people.lock());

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
const page = (picksTime: boolean) =>
  around(
    <YourPost
      questId={questId}
      picksTime={picksTime}
      onBack={onBack}
      onPostAsNew={onPostAsNew}
      onPostAgain={onPostAgain}
      isPaused={false}
    />,
  );

const ready = (data: MyPost, update: string | null = null) => ({ status: "ready", data, update });
async function show(data: MyPost, { picksTime = false, update = null as string | null } = {}) {
  answer = ready(data, update);
  const view = await render(page(picksTime));
  // What this phone keeps has been read.
  await act(() => Promise.resolve());
  return view;
}
const user = userEvent.setup();
const button = (name: string) => screen.getByRole("button", { name });
const tap = (name: string) => user.press(button(name));
const type = (label: string, text: string) =>
  fireEvent.changeText(screen.getByLabelText(label), text);
const sees = (words: string | RegExp) => {
  expect(screen.getByText(words)).toBeOnTheScreen();
};
const seesNot = (words: string | RegExp) => {
  expect(screen.queryByText(words)).toBeNull();
};
/** It slides away first. */
const sheetGoes = () =>
  waitFor(() => {
    expect(screen.queryByRole("button", { name: /^(Save changes|Send to)/ })).toBeNull();
  });
const refusal = (code: string, message: string) => ({ ok: false, code, message });

describe("before anyone is booked", () => {
  test.each([
    ["a quest for everyone", posted, ["No one has applied yet.", "Neighbors nearby can see it."]],
    [
      "first come, for people they picked",
      {
        ...posted,
        quest: {
          ...quest,
          hiring: { mode: "first_come", claimRangeMinutes: null },
          audience: { kind: "regulars", workerIds: [maya.workerId], responseHours: 4 },
        } satisfies QuestDetails,
      },
      ["No one is on the way yet."],
    ],
    ["one offer", { ...posted, waitingOffers: 1 }, ["1 offer"]],
    ["three offers", { ...posted, waitingOffers: 3 }, ["3 offers"]],
  ])("%s shows who applied", async (_, post, lines) => {
    await show(post);
    sees("Stack my firewood");
    sees(/your place · \$80/);
    for (const line of lines) sees(line);
    if (lines.length === 1) seesNot("Neighbors nearby can see it.");
    expect(button("Edit quest")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Add extra work" })).toBeNull();
    seesNot("Terms are locked");
  });

  test("it says when the post ends by itself", async () => {
    await show(posted);
    sees(/^If nobody is booked in 30 days, .* the quest expires and you pay nothing\.$/);
  });

  test("a private post says why, and can be edited", async () => {
    await show({ ...posted, status: "private" });
    sees("Private until a card works");
    seesNot("No one has applied yet.");
    expect(button("Edit quest")).toBeVisible();
  });

  test("the sheet changes the title, pay and time, and saves the whole quest", async () => {
    send.mockResolvedValue({ ok: true, data: {} });
    await show(posted);
    await tap("Edit quest");
    sees("You can change almost anything until you pick someone.");
    await type("What needs doing", "Stack and cover my firewood");
    await tap("Increase pay");
    await tap("Save changes");
    expect(send.mock.calls[0]?.slice(0, 2)).toEqual([
      "editQuest",
      { questId, quest: { ...quest, title: "Stack and cover my firewood", payCents: 8500 } },
    ]);
    expect(refresh).toHaveBeenCalledWith(["loadMyPost", "listMyPosts", "loadQuest"]);
    sees("Changes saved");
    await sheetGoes();
  });

  test.each([
    [1, "The person who offered is told."],
    [3, "The 3 people who offered are told."],
  ])(
    "with %s offers the sheet says who is told, and the kind of pay is locked",
    async (n, told) => {
      await show({ ...posted, waitingOffers: n });
      await tap("Edit quest");
      sees(`You can change almost anything until you pick someone. ${told}`);
      await tap("By the hour");
      sees(lockWords.offers);
    },
  );

  test("a help request has no pay to change", async () => {
    const { payCents: _cents, payUnit: _unit, ...rest } = quest;
    await show({ ...posted, quest: { ...rest, kind: "help" } });
    sees("Change the time or the details before you pick someone");
    await tap("Edit quest");
    sees(/A help request has no pay\.$/);
    expect(screen.queryByRole("button", { name: "Increase pay" })).toBeNull();
  });

  test("a refused save says why and keeps what was typed. Opening it again starts fresh", async () => {
    send.mockResolvedValue(refusal("job_not_open", "Someone is booked now."));
    await show(posted);
    await tap("Edit quest");
    await type("What needs doing", "Another title");
    await tap("Save changes");
    sees("Someone is booked now.");
    expect(screen.getByDisplayValue("Another title")).toBeVisible();
    await tap("Close");
    await tap("Edit quest");
    expect(screen.getByDisplayValue("Stack my firewood")).toBeVisible();
    seesNot("Someone is booked now.");
  });

  test("a save with no signal says it didn't go", async () => {
    send.mockResolvedValue(refusal("no_signal", "x"));
    await show(posted, { update: "noSignal" });
    sees(/Picking someone waits for a signal\./);
    await tap("Edit quest");
    expect(button("Save changes")).toHaveProp("accessibilityHint", words.needsSignal);
    await tap("Save changes");
    sees(words.actionFailed);
    expect(refresh).not.toHaveBeenCalled();
  });

  test("a quest with no title isn't sent", async () => {
    await show(posted);
    await tap("Edit quest");
    await type("What needs doing", "  ");
    sees("Add a short title first");
    await tap("Save changes");
    expect(send).not.toHaveBeenCalled();
  });

  test("Change something else opens the whole form with what they changed", async () => {
    await show(posted);
    await tap("Edit quest");
    await type("What needs doing", "Another title");
    await tap("Change something else");
    expect(screen.getByLabelText("Step 1 of 3, Details")).toBeVisible();
    expect(screen.getByDisplayValue("Another title")).toBeVisible();
    await tap("Close");
  });
});

describe("when the time passed", () => {
  const late = {
    ...posted,
    quest: {
      ...quest,
      startsAt: new Date(day - 103 * HOUR).toISOString(),
      endsAt: new Date(day - 101 * HOUR).toISOString(),
    },
  };

  test("it says so, and one tap picks the same hours tomorrow", async () => {
    send.mockResolvedValue({ ok: true, data: {} });
    await show(late);
    sees("The time passed");
    seesNot("No one has applied yet.");
    await tap("Pick a new time");
    await tap("Save changes");
    const sent = send.mock.calls[0]?.[1] as { quest: QuestDetails };
    expect(Date.parse(sent.quest.startsAt)).toBeGreaterThan(Date.now());
    expect(Date.parse(sent.quest.endsAt) - Date.parse(sent.quest.startsAt)).toBe(2 * HOUR);
  });

  test("from Posted, the sheet opens by itself, once", async () => {
    const view = await show(late, { picksTime: true });
    expect(button("Save changes")).toBeVisible();
    await tap("Close");
    await sheetGoes();
    await view.rerender(page(true));
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
  });

  test("from Posted, it stays shut when someone is booked by now", async () => {
    await show({ ...late, ...booked, quest: late.quest }, { picksTime: true });
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
  });
});

describe("once someone is booked", () => {
  test("the agreed terms show, with the agreed pay, and nothing can be edited", async () => {
    await show({
      ...booked,
      quest: {
        ...quest,
        tools: [
          { name: "Gloves", source: "worker_brings" },
          { name: "Wheelbarrow", source: "poster_has" },
        ],
        materials: "worker_buys",
      },
      extraWork: [extra("accepted")],
    });
    sees("Terms are locked");
    sees(/^When · /);
    sees("Pay · $120");
    sees("Tools · Maya brings Gloves");
    sees("Tools · You provide Wheelbarrow");
    sees("Materials · Maya buys them, you pay back");
    sees("Extra work · Split the kindling · +$20");
    sees(
      "Maya is booked, so these can’t change on them. Need more done? Ask for extra work. Maya can say yes or no.",
    );
    expect(screen.queryByRole("button", { name: "Edit quest" })).toBeNull();
  });

  test.each(["proof_sent", "fix_asked", "dispute"] as const)(
    "%s keeps the terms and takes no more extra work",
    async (status) => {
      await show({ ...booked, status });
      sees("Maya is booked, so these can’t change on them.");
      expect(screen.queryByRole("button", { name: "Add extra work" })).toBeNull();
    },
  );

  test.each([
    ["done", null],
    ["canceled", "Canceled"],
  ] as const)("%s shows only what it was", async (status, line) => {
    await show({ ...booked, status, extraWork: [extra("denied")] });
    sees(/your place · \$120/);
    if (line) sees(line);
    seesNot("Terms are locked");
    seesNot(/said no/);
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });

  test("a worker whose account is gone shows as Someone", async () => {
    await show({ ...booked, hired: null });
    sees(/^Someone is booked/);
  });

  test("extra work is sent with its pay, and the sheet is empty the next time", async () => {
    send.mockResolvedValue({ ok: true, data: {} });
    await show(booked);
    await tap("Add extra work");
    await type("What else needs doing", " Split the kindling ");
    await tap("Increase added pay");
    await tap("Send to Maya");
    expect(send.mock.calls[0]?.slice(0, 2)).toEqual([
      "addExtraWork",
      { questId, description: "Split the kindling", addedPayCents: 2500 },
    ]);
    expect(refresh).toHaveBeenCalledWith(["loadMyPost", "listMyPosts"]);
    sees("Sent to Maya");
    await tap("Add extra work");
    expect(screen.getByLabelText("What else needs doing")).toHaveDisplayValue("");
  });

  test("a help request asks for extra work with no pay", async () => {
    send.mockResolvedValue({ ok: true, data: {} });
    const { payCents: _cents, payUnit: _unit, ...rest } = quest;
    await show({ ...booked, quest: { ...rest, kind: "help" }, hiredPay: null });
    seesNot(/^Pay · /);
    await tap("Add extra work");
    expect(screen.queryByLabelText("Added pay")).toBeNull();
    await type("What else needs doing", "Sweep up");
    await tap("Send to Maya");
    expect(send.mock.calls[0]?.[1]).toMatchObject({ addedPayCents: 0 });
  });

  test.each(["4", "100000", "", "7.5"])("added pay of %j isn't sent", async (pay) => {
    await show(booked);
    await tap("Add extra work");
    await type("What else needs doing", "Sweep up");
    await type("Added pay", pay);
    await tap("Send to Maya");
    sees("Extra work starts at $5 and goes up to $99,999.");
    expect(send).not.toHaveBeenCalled();
  });

  test.each([
    ["no_signal", words.actionFailed, 0],
    ["extra_work_waiting", "Maya hasn’t answered the last one yet.", 1],
  ])(
    "when it fails with %s it says so and keeps what they typed",
    async (code, line, refreshes) => {
      send.mockResolvedValue(refusal(code, "Maya hasn’t answered the last one yet."));
      await show(booked, { update: "noSignal" });
      await tap("Add extra work");
      expect(button("Send to Maya")).toHaveProp("accessibilityHint", words.needsSignal);
      await type("What else needs doing", "Sweep up");
      await tap("Send to Maya");
      sees(line);
      expect(refresh).toHaveBeenCalledTimes(refreshes);
      await tap("Close");
      await tap("Add extra work");
      expect(screen.getByDisplayValue("Sweep up")).toBeVisible();
    },
  );

  test("while it waits, they can't ask for more", async () => {
    await show({ ...booked, extraWork: [extra("pending")] });
    sees("Extra work sent");
    sees("Split the kindling · +$20");
    sees("Waiting on Maya.");
    expect(screen.queryByRole("button", { name: "Add extra work" })).toBeNull();
  });

  test("a no can be posted as its own quest", async () => {
    await show({ ...booked, extraWork: [extra("denied")] });
    await screen.findByText("Maya said no to the extra work");
    await tap("Post as a new quest");
    expect(onPostAsNew).toHaveBeenCalledWith({
      extraWorkId,
      description: "Split the kindling",
      addedPayCents: 2000,
      kind: "paid",
      jobType: "Firewood",
      place: quest.place,
    });
  });

  test("Not now puts a no away for good on this phone", async () => {
    const view = await show({ ...booked, extraWork: [extra("denied")] });
    await screen.findByText("Maya said no to the extra work");
    await tap("Not now");
    seesNot("Maya said no to the extra work");
    await view.unmount();
    await show({ ...booked, extraWork: [extra("denied")] });
    await act(() => new Promise((done) => setTimeout(done, 50)));
    seesNot("Maya said no to the extra work");
    expect(button("Add extra work")).toBeVisible();
  });

  test("a no that is already on its way as a quest is gone", async () => {
    waiting = [
      {
        id: 7,
        action: "postQuest",
        input: { postKey: questId, fromExtraWorkId: extraWorkId, quest },
        questId: null,
        words: { name: "your quest" },
        since: new Date(),
        state: { at: "noSignal" },
      } as unknown as Waiting,
    ];
    await show({ ...booked, extraWork: [extra("denied")] });
    await act(() => new Promise((done) => setTimeout(done, 50)));
    seesNot("Maya said no to the extra work");
  });
});

describe("when it ended with nobody booked", () => {
  const ended: MyPost = { ...posted, status: "canceled", endedBecause: "expired" };

  test.each([
    ["expired", "This quest expired", "It was up for 30 days and nobody was booked", true],
    ["job_passed", "This quest expired", "The day passed and nobody was booked", true],
    ["account_closed", "This quest came down", "It came down when your account was closed.", false],
  ] as const)("%s says why, and it can be posted again", async (because, title, line, hasTip) => {
    await show({ ...ended, endedBecause: because });
    expect(screen.getByRole("header", { name: title })).toBeOnTheScreen();
    sees(line);
    if (hasTip) sees("More people may offer if you raise the pay or change the day.");
    else seesNot(/^More people may offer/);
    seesNot("Canceled");
    seesNot(/the quest expires and you pay nothing/);
    await tap("Post it again");
    expect(onPostAgain).toHaveBeenCalledTimes(1);
  });

  test.each([
    ["on_its_way", "Your card", "Anything held or charged goes back in full"],
    ["done", "Your card is all clear", "Anything held or charged went back in full"],
  ] as const)("the card is %s", async (cardBack, title, line) => {
    await show({ ...ended, cardBack });
    expect(screen.getByRole("header", { name: title })).toBeOnTheScreen();
    sees("You pay nothing for this quest");
    sees(line);
  });

  test("a help request has no card, and no pay to raise", async () => {
    const { payCents: _cents, payUnit: _unit, ...rest } = quest;
    await show({ ...ended, quest: { ...rest, kind: "help" }, cardBack: null });
    seesNot(/^Your card/);
    sees("More people may offer if you change the day.");
  });
});

test.each([
  ["loading", { status: "loading" }, /^Loading your post/],
  ["no signal and nothing saved", { status: "failed", why: "noSignal" }, words.needsSignal],
  ["a failure", { status: "failed", why: "failed" }, /your post/],
  ["a quest that is gone", { status: "gone", message: "x" }, "This quest is no longer up."],
])("%s has its own words, and Back works", async (_, state, line) => {
  answer = state;
  await render(page(false));
  expect(
    screen.queryAllByText(line).length + screen.queryAllByLabelText(line).length,
  ).toBeGreaterThan(0);
  await tap("Back");
  expect(onBack).toHaveBeenCalledTimes(1);
});
