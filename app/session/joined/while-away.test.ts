// The screens and a wake-up never have one person's things open together. Each test watches what was
// opened, and that it was closed before the other one got its turn.
import type { Outbox } from "../../outbox/outbox";
import type { readSaved } from "../phone-store";
import type { createJoin, Join } from "./join";
import { closeForWakeUp, findOutbox, takeOver } from "./while-away";

type Saved = Awaited<ReturnType<typeof readSaved>>;
type Setup = Parameters<typeof createJoin>[0];

const mockReadSaved = jest.fn<Promise<Saved>, []>();
jest.mock("../phone-store", () => ({ readSaved: () => mockReadSaved() }));

/** What happened, in order. */
let happened: string[] = [];
/** How each wake-up opened its things. */
let mockSetups: Setup[] = [];
jest.mock("./join", () => ({
  createJoin: (setup: Setup) => {
    mockSetups.push(setup);
    return mockJoin(`wake-up ${String(mockSetups.length)}`);
  },
}));

/** Opens as soon as it is asked to. Its outbox is known by its name. */
function mockJoin(name: string): Join {
  let isOpen = false;
  const watchers = new Set<() => void>();
  const change = (next: boolean, what: string) => {
    isOpen = next;
    happened.push(`${name} ${what}`);
    watchers.forEach((tell) => {
      tell();
    });
  };
  const things = { outbox: outboxOf(name) } as Extract<
    ReturnType<Join["look"]>,
    { at: "open" }
  >["things"];
  return {
    look: () => (isOpen ? { at: "open", things } : { at: "opening" }),
    watch: (onChange) => {
      watchers.add(onChange);
      return () => watchers.delete(onChange);
    },
    open: () => {
      change(true, "opens");
      return Promise.resolve();
    },
    startFresh: jest.fn(),
    toldNeverSent: jest.fn(),
    close: () => {
      change(false, "closes");
    },
  };
}

const outboxes = new Map<string, Outbox>();
function outboxOf(name: string): Outbox {
  const outbox = outboxes.get(name) ?? ({ name } as unknown as Outbox);
  outboxes.set(name, outbox);
  return outbox;
}

const accountId = "5f0c2f3e-7f0b-4a55-9d55-0f6b0c1d2e3f";
const people = {} as Parameters<typeof findOutbox>[0];
const wake = () => findOutbox(people, "https://questing.test");
/** The screens come, and open theirs. Gives what the app calls once they are gone. */
function showScreens(name = "screens") {
  const join = mockJoin(name);
  const giveBack = takeOver(join);
  void join.open();
  return giveBack;
}

let leaveScreens = () => {};

beforeEach(() => {
  happened = [];
  mockSetups = [];
  mockReadSaved.mockResolvedValue({
    session: { accountId, sessionToken: "token" },
    account: null,
  });
});

afterEach(() => {
  leaveScreens();
  leaveScreens = () => {};
  closeForWakeUp();
});

test("the screens open theirs only after the wake-up's are closed", async () => {
  expect(await wake()).toBe(outboxOf("wake-up 1"));
  expect(mockSetups[0]?.isCurrent()).toBe(true);
  leaveScreens = showScreens();
  expect(happened).toEqual(["wake-up 1 opens", "wake-up 1 closes", "screens opens"]);
  // Nothing late from the wake-up counts any more.
  expect(mockSetups[0]?.isCurrent()).toBe(false);
});

test("a wake-up uses what the screens have open, and never closes it", async () => {
  leaveScreens = showScreens();
  closeForWakeUp();
  expect(await wake()).toBe(outboxOf("screens"));
  expect(happened).toEqual(["screens opens"]);
});

test("screens that come while the phone is being read keep their place", async () => {
  let giveSaved = (_saved: Saved) => {};
  mockReadSaved.mockReturnValue(
    new Promise((resolve) => {
      giveSaved = resolve;
    }),
  );
  const found = wake();
  leaveScreens = showScreens();
  giveSaved({ session: { accountId, sessionToken: "token" }, account: null });
  expect(await found).toBe(outboxOf("screens"));
  expect(happened).toEqual(["screens opens"]);
});

test("once the screens are gone, a wake-up opens its own", async () => {
  const leaveFirst = showScreens("first screens");
  leaveScreens = showScreens("next screens");
  leaveFirst(); // Late, so the next ones stay.
  expect(await wake()).toBe(outboxOf("next screens"));
  leaveScreens();
  expect(await wake()).toBe(outboxOf("wake-up 1"));
});

test.each([
  ["nobody is signed in", null],
  ["someone is half way out", { leaving: accountId }],
])("nothing opens when %s", async (_when, saved) => {
  mockReadSaved.mockResolvedValue(saved);
  expect(await wake()).toBeNull();
  expect(happened).toEqual([]);
});

test.each([
  ["the server ends the sign-in", () => mockSetups[0]?.onSignInEnded()],
  ["the app says nobody is in", closeForWakeUp],
])("when %s, the wake-up's are closed and never used again", async (_when, end) => {
  await wake();
  end();
  expect(happened).toEqual(["wake-up 1 opens", "wake-up 1 closes"]);
  expect(mockSetups[0]?.isCurrent()).toBe(false);
  expect(await wake()).toBe(outboxOf("wake-up 2"));
});
