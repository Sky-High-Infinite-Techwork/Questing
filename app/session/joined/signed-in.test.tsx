// The whole app with two people on one phone. The phone's store, database and files are real enough to
// keep things between them, and the server knows each sign-in by its own token.
import { act, fireEvent, render, screen, userEvent } from "@testing-library/react-native";
import { Directory, Paths } from "expo-file-system";
import { use, useEffect } from "react";
import { AccessibilityInfo, Text } from "react-native";

import App from "../../App";
import { useReads } from "../../data/use-read";
import { addPhoto } from "../../files/phone-files";
import { FilesContext } from "../../files/use-file";
import { createFakeServer, type FakeServer, refusal } from "../../outbox/fake-server";
import { sendAll } from "../../outbox/send-all";
import { countUnsent } from "../../outbox/things";
import { SendContext } from "../../outbox/use-action";
import { useOutbox } from "../../outbox/use-outbox";
import { secureStore, setItemAsync } from "../../store/fake-secure-store";
import { createPeopleStore, type PeopleStore } from "../../store/people-store";
import { useStore } from "../../store/use-kept";
import { ThemeProvider } from "../../theme/theme";
import { useToast } from "../../ui/toast";
import { createSignIn, type Place } from "../sign-in";
import { SignInContext, useSignIn } from "../use-sign-in";
import { SignedIn } from "./signed-in";
import { useSignOut } from "./use-sign-out";
import { findOutbox } from "./while-away";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock("expo-constants", () => ({
  __esModule: true,
  default: { expoConfig: { extra: { serverUrl: "https://questing.test" } } },
}));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);
jest.mock("../../outbox/while-closed", () => ({ wakeWhileWaiting: () => jest.fn() }));
const mockNetwork = new Set<(state: object) => void>();
jest.mock("expo-network", () => ({
  addNetworkStateListener: (listen: (state: object) => void) => {
    mockNetwork.add(listen);
    return { remove: () => mockNetwork.delete(listen) };
  },
}));
jest.mock("expo-secure-store", () => jest.requireActual<object>("../../store/fake-secure-store"));
jest.mock("expo-sqlite", () => jest.requireActual<object>("../../store/fake-sqlite"));
jest.mock("expo-file-system", () => jest.requireActual<object>("../../store/fake-files"));
jest.mock("expo-crypto", () => jest.requireActual<object>("../../store/fake-crypto"));

const fence = "11111111-1111-4111-8111-111111111111";
const lawn = "22222222-2222-4222-8222-222222222222";
const robin = {
  accountId: "5f0c2f3e-7f0b-4a55-9d55-0f6b0c1d2e3f",
  firstName: "Robin",
  phone: "3075550148",
};
const wren = {
  accountId: "0b4a2f0e-7d0f-4d5e-9d0c-3f6f5f0a1b2c",
  firstName: "Wren",
  phone: "3075550149",
};
type Person = typeof robin;

let server: FakeServer;
/** Who each token belongs to. */
const signIns = new Map<string, Person>();
const ended = new Set<string>();
/** Answers for this token wait until `letGo`. */
let heldToken: string | null = null;
let held: (() => void)[] = [];
let oldAppToken: string | null = null;

interface Input extends Record<string, unknown> {
  phone?: string;
  endKey?: string;
}

function answerFor(name: string, input: Input, token: string): object | null {
  if (name === "signOut" && input.endKey) {
    ended.add(input.endKey.replace("key of ", ""));
    return { ok: true, data: {} };
  }
  if (ended.has(token)) return refusal("not_signed_in");
  if (token !== "" && token === oldAppToken) return refusal("update_needed");
  if (name === "requestLogInCode") {
    return { ok: true, data: { expiresAt: "2027-01-14T19:00:00Z" } };
  }
  if (name === "logIn") {
    const person = input.phone?.endsWith(wren.phone) ? wren : robin;
    const sessionToken = `${person.firstName}-${String(signIns.size + 1)}`;
    signIns.set(sessionToken, person);
    return {
      ok: true,
      data: { accountId: person.accountId, sessionToken, endKey: `key of ${sessionToken}` },
    };
  }
  const person = signIns.get(token);
  if (name !== "loadMyAccount" || !person) return null;
  const { accountId, firstName } = person;
  const rest = { town: "Afton", findsWork: true, postsQuests: false, isIdVerified: false };
  return { ok: true, data: { accountId, firstName, ...rest } };
}

const asFetch = (async (
  url: string,
  options: RequestInit & { headers?: Record<string, string> },
) => {
  const token = (options.headers?.Authorization ?? "").replace("Bearer ", "");
  if (!server.hasSignal) throw new TypeError("Network request failed");
  if (token !== "" && token === heldToken) {
    await new Promise<void>((resolve) => held.push(resolve));
  }
  const name = url.split("/actions/")[1];
  const input = JSON.parse((options.body as string | undefined) ?? "{}") as Input;
  const answer = name === undefined ? null : answerFor(name, input, token);
  if (!answer) return server.fetch(url, options);
  server.asked.push({ name: name ?? "", input, requestId: "", token: `Bearer ${token}` });
  return Response.json(answer);
}) as unknown as typeof fetch;

/** What the screens have now. Null while the signed-in screens are not on screen. */
let now: ReturnType<typeof useEverything> | null = null;

function useEverything() {
  const files = use(FilesContext);
  const send = use(SendContext);
  if (!files || !send) throw new Error("Something is missing.");
  return {
    store: useStore(),
    reads: useReads(),
    outbox: useOutbox(),
    files,
    send,
    toast: useToast(),
    signOut: useSignIn().signOut,
    signingOut: useSignOut(),
  };
}

/** Stands in for the tabs, and holds everything a screen can get. */
function Screens() {
  const everything = useEverything();
  useEffect(() => {
    now = everything;
    return () => {
      now = null;
    };
  });
  return <Text>Signed-in screens</Text>;
}

const settle = () => act(() => jest.advanceTimersByTimeAsync(1000));
const tap = async (name: string) => {
  await fireEvent.press(screen.getByRole("button", { name }));
  await settle();
};

async function openApp(props: { phonePeople?: PeopleStore } = {}) {
  await render(<App home={<Screens />} {...props} />);
  await settle();
}

/** Logs in for real, and gives the token of this one sign-in. */
async function logIn(person: Person): Promise<string> {
  await tap("I already have an account");
  await fireEvent.changeText(screen.getByLabelText("Mobile number"), person.phone);
  await settle();
  await tap("Continue");
  await fireEvent.changeText(screen.getByLabelText("6-digit code"), "482913");
  await settle();
  return `${person.firstName}-${String(signIns.size)}`;
}

function have() {
  if (!now) throw new Error("The signed-in screens are not open.");
  return now;
}

/** The server ends it, and the app finds out from saved answers. */
async function endOnServer(token: string) {
  ended.add(token);
  await act(() => have().reads.load("loadMyAccount", "{}"));
  await settle();
  expect(screen.getByRole("alert")).toHaveTextContent(/Your sign-in ended/);
}

const save = (questId: string) =>
  act(() =>
    have().outbox.enqueue(
      "saveQuest",
      { questId },
      { questId, words: { name: "your save" }, refreshes: [] },
    ),
  );

/** Opens an answer as a screen would, and gives what it shows. */
async function lookAtAccount() {
  const { reads } = have();
  const stop = reads.watch("loadMyAccount", "{}", () => undefined);
  await settle();
  const shown = reads.look("loadMyAccount", "{}");
  stop();
  return shown;
}

async function lookAtPhoto(id: string) {
  const { files } = have();
  const stop = files.watch(id, () => undefined);
  await act(() => files.load(id));
  const shown = files.look(id);
  stop();
  return shown;
}

beforeEach(() => {
  jest.useFakeTimers({ now: new Date(2027, 0, 14, 9, 30) });
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(true);
  jest.spyOn(globalThis, "fetch").mockImplementation(asFetch);
  server = createFakeServer();
  signIns.clear();
  ended.clear();
  heldToken = null;
  held = [];
  oldAppToken = null;
  now = null;
  secureStore.items.clear();
  secureStore.isShut = false;
  const all = new Directory(Paths.document, "people");
  if (all.exists) all.delete();
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test("the next person gets nothing of the last one, who gets it all back", async () => {
  await openApp();
  const first = await logIn(robin);
  const leaveScreen = have().reads.watch("loadMyAccount", "{}", () => undefined);
  await act(() => have().reads.load("loadMyAccount", "{}"));
  leaveScreen();
  server.hasSignal = false;
  await save(fence);
  const photo = await act(() => addPhoto(have().store, new Uint8Array([1, 2, 3])));
  if (!photo.ok) throw new Error(photo.why);
  expect(await lookAtPhoto(photo.id)).toMatchObject({ status: "ready" });
  // The sign-in ends as soon as the phone hears from the server, and the save has not gone.
  server.hasSignal = true;
  const { store } = have();
  await endOnServer(first);
  await expect(store.read("SELECT 1")).rejects.toThrow();

  const second = await logIn(wren);
  expect(have().store.accountId).toBe(wren.accountId);
  expect(have().outbox.list()).toEqual([]);
  expect(await lookAtAccount()).toEqual({ status: "loading" });
  expect(await lookAtPhoto(photo.id)).toEqual({ status: "gone" });
  await act(() => jest.advanceTimersByTimeAsync(10 * 60_000));
  expect(server.ran).toEqual([]);
  await endOnServer(second);

  const third = await logIn(robin);
  // From this phone: nothing asked the server for it since.
  expect(await lookAtAccount()).toMatchObject({ status: "ready", data: { firstName: "Robin" } });
  expect(await lookAtPhoto(photo.id)).toMatchObject({ status: "ready" });
  await act(() => jest.advanceTimersByTimeAsync(60_000));
  expect(server.ran.map(({ name, token }) => [name, token])).toEqual([
    ["saveQuest", `Bearer ${third}`],
  ]);
});

test("nothing late from the last person reaches the next one", async () => {
  await openApp();
  const first = await logIn(robin);
  const old = have();
  heldToken = first;
  const late = [old.reads.load("loadMyAccount", "{}"), old.send("loadMyAccount", {})];
  await save(fence);
  await settle();
  // Their photos hear that the sign-in is over, while all the others still wait for an answer.
  heldToken = null;
  ended.add(first);
  await act(() => old.files.load(lawn));
  await settle();
  await logIn(wren);
  const before = server.asked.length;

  expect(held.length).toBeGreaterThanOrEqual(3);
  held.forEach((letGo) => {
    letGo();
  });
  await act(() => Promise.all(late));
  await settle();
  expect(have().store.accountId).toBe(wren.accountId);
  expect(have().outbox.list()).toEqual([]);
  // The next step of something the first person started.
  expect(await old.send("loadMyAccount", {})).toMatchObject({ ok: false, code: "not_signed_in" });
  await old.reads.load("loadMyAccount", "{}");
  await old.files.load(fence);
  const since = server.asked.slice(before);
  expect(since.filter(({ token }) => token !== `Bearer ${first}`)).toEqual([]);
  expect(since).toHaveLength(held.length);
});

test("signing out with no signal wipes the phone, and ends only that sign-in later", async () => {
  await openApp();
  const first = await logIn(robin);
  server.hasSignal = false;
  await save(fence);
  const { store, signOut } = have();
  await act(signOut);
  await settle();
  expect(now).toBeNull();
  expect(screen.getByRole("button", { name: "I already have an account" })).toBeVisible();
  expect(store.folder.exists).toBe(false);
  const kept = [...secureStore.items.values()].join();
  expect(kept).toContain(`"toEnd":["key of ${first}"]`);
  expect(kept.replace(`key of ${first}`, "")).not.toMatch(
    new RegExp(`${first}|${robin.accountId}|${robin.firstName}`),
  );

  // The app starts again, and someone else logs in before the phone has told the server.
  await screen.unmount();
  await openApp();
  expect(ended.size).toBe(0);
  server.hasSignal = true;
  const second = await logIn(wren);
  await act(() => jest.advanceTimersByTimeAsync(10 * 60_000));
  expect([...ended]).toEqual([first]);
  expect(server.asked.filter(({ name }) => name === "signOut")).toEqual([
    expect.objectContaining({ input: { endKey: `key of ${first}` }, token: "Bearer " }),
  ]);
  expect(have().store.accountId).toBe(wren.accountId);
  expect(server.ran).toEqual([]);

  // With a signal, it ends at once.
  await act(have().signOut);
  await settle();
  expect([...ended]).toEqual([first, second]);
  await logIn(robin);
  expect(have().outbox.list()).toEqual([]);
});

describe("the server hears that a sign-in is over", () => {
  /** Robin signed out with no signal, and the app was closed. */
  async function leaveWithNoSignal() {
    await openApp();
    const token = await logIn(robin);
    server.hasSignal = false;
    await act(have().signOut);
    await settle();
    await screen.unmount();
    // Long enough that no try from before is still waiting its turn.
    await act(() => jest.advanceTimersByTimeAsync(1000));
    return token;
  }

  test("when the app starts", async () => {
    const token = await leaveWithNoSignal();
    jest.clearAllTimers();
    server.hasSignal = true;
    await openApp();
    expect([...ended]).toEqual([token]);
  });

  test("when a signal is back", async () => {
    const token = await leaveWithNoSignal();
    jest.clearAllTimers();
    await openApp();
    jest.clearAllTimers(); // Nothing tries by itself, so only the signal can do it.
    server.hasSignal = true;
    await act(() => {
      mockNetwork.forEach((listen) => {
        listen({ isConnected: true, type: "CELLULAR" });
      });
    });
    await settle();
    expect([...ended]).toEqual([token]);
  });

  test("when the sign-in was kept by an older app, with its end key inside", async () => {
    const sessionToken = "Robin-1";
    signIns.set(sessionToken, robin);
    const session = { accountId: robin.accountId, sessionToken, endKey: `key of ${sessionToken}` };
    secureStore.items.set("session", JSON.stringify({ session, account: null }));
    await openApp();
    await act(have().signOut);
    await settle();
    expect([...ended]).toEqual([sessionToken]);
    expect([...secureStore.items.values()].join()).not.toContain(sessionToken);
  });
});

describe("things that never sent, after more than 30 days signed out", () => {
  /** They come back after `days`, with the app started again in between. */
  async function comeBackAfter(days: number, ...questIds: string[]) {
    await openApp();
    const first = await logIn(robin);
    heldToken = first;
    for (const questId of questIds) await save(questId);
    // The sign-in ends before the saves are answered, so they stay.
    heldToken = null;
    await endOnServer(first);
    await screen.unmount();
    jest.setSystemTime(Date.now() + days * 24 * 60 * 60_000);
    await openApp();
    await logIn(robin);
  }
  const title = /never sent, because you were signed out for more than 30 days\./;

  test("they hear how many, until they close it, and not again", async () => {
    await comeBackAfter(31, fence, lawn);
    expect(screen.getByRole("header", { name: title })).toHaveTextContent(/^2 things never/);
    expect(screen.getByText("They’re gone from this phone.")).toBeVisible();

    // The app stops before they close it, so it is said again.
    await screen.unmount();
    await openApp();
    await userEvent.press(screen.getByRole("button", { name: "Got it" }));
    await settle();
    expect(screen.queryByRole("header", { name: title })).toBeNull();

    await screen.unmount();
    await openApp();
    expect(screen.getByText("Signed-in screens")).toBeVisible();
    expect(screen.queryByRole("header", { name: title })).toBeNull();
  });

  test("one thing reads as one thing", async () => {
    await comeBackAfter(31, fence);
    expect(screen.getByRole("header", { name: title })).toHaveTextContent(/^1 thing never/);
    expect(screen.getByText("It’s gone from this phone.")).toBeVisible();
  });

  test("when the phone can't save that they know, it closes and they go on", async () => {
    await comeBackAfter(31, fence);
    secureStore.isShut = true;
    await tap("Got it");
    expect(screen.queryByRole("header", { name: title })).toBeNull();
    expect(screen.getByText("Signed-in screens")).toBeVisible();
  });

  test("within 30 days nothing is lost, and nothing is said", async () => {
    await comeBackAfter(29, fence);
    expect(screen.getByText("Signed-in screens")).toBeVisible();
    expect(screen.queryByRole("header", { name: title })).toBeNull();
  });
});

describe("signing out with things waiting", () => {
  const step = () => have().signingOut.step;
  const start = async () => {
    await act(() => {
      have().signingOut.start();
    });
    await settle();
  };

  test("with a signal they go first, and nothing is asked", async () => {
    await openApp();
    await logIn(robin);
    server.holds = true;
    await save(fence);
    await settle();
    await start();
    expect(step()).toEqual({ at: "sending", count: 1 });
    server.letGo();
    await settle();
    expect(now).toBeNull();
    expect(server.ran).toHaveLength(1);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("whoever stays is not signed out by what was on its way", async () => {
    await openApp();
    await logIn(robin);
    server.holds = true;
    await save(fence);
    await settle();
    await start();
    await act(() => {
      have().signingOut.stay();
    });
    server.letGo();
    await settle();
    expect(step()).toEqual({ at: "idle" });
    expect(server.ran).toHaveLength(1);
  });

  test("what didn't go is counted again before it is deleted", async () => {
    await openApp();
    await logIn(robin);
    server.hasSignal = false;
    await save(fence);
    await start();
    expect(step()).toEqual({ at: "asking", unsent: 1, unsure: 0 });
    await save(lawn);
    const { deleteAndLeave } = have().signingOut;
    await act(deleteAndLeave);
    await settle();
    expect(step()).toEqual({ at: "asking", unsent: 2, unsure: 0 });
    await act(have().signingOut.deleteAndLeave);
    await settle();
    expect(now).toBeNull();
    server.hasSignal = true;
    await logIn(robin);
    expect(have().outbox.list()).toEqual([]);
    expect(server.ran).toEqual([]);
  });

  test("while it asks, only their answer does anything", async () => {
    await openApp();
    await logIn(robin);
    server.hasSignal = false;
    await save(fence);
    await start();
    const asking = { at: "asking", unsent: 1, unsure: 0 };
    expect(step()).toEqual(asking);
    server.hasSignal = true;
    server.holds = true;
    await start();
    expect(step()).toEqual(asking);
  });

  test("it asks again when more may have gone through by now", async () => {
    await openApp();
    await logIn(robin);
    server.hasSignal = false;
    await save(fence);
    await start();
    expect(step()).toEqual({ at: "asking", unsent: 1, unsure: 0 });
    server.hasSignal = true;
    server.holds = true;
    await act(() => jest.advanceTimersByTimeAsync(60_000));
    await act(have().signingOut.deleteAndLeave);
    await settle();
    expect(step()).toEqual({ at: "asking", unsent: 0, unsure: 1 });
  });

  test("a screen that went away while it was sending signs nobody out", async () => {
    await openApp();
    await logIn(robin);
    server.holds = true;
    await save(fence);
    await settle();
    await start();
    await screen.rerender(<App home={<Text>Another screen</Text>} />);
    server.letGo();
    await settle();
    expect(server.ran).toHaveLength(1);
    expect(screen.getByText("Another screen")).toBeVisible();
  });

  test("nobody is signed out by a yes that nothing asked for", async () => {
    await openApp();
    await logIn(robin);
    await act(have().signingOut.deleteAndLeave);
    await settle();
    expect(step()).toEqual({ at: "idle" });
  });

  test("once they are leaving, staying is too late", async () => {
    await openApp();
    await logIn(robin);
    let finish = () => {};
    setItemAsync.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await start();
    expect(step()).toEqual({ at: "leaving" });
    await act(() => {
      have().signingOut.stay();
    });
    expect(step()).toEqual({ at: "leaving" });
    finish();
    await settle();
    expect(now).toBeNull();
  });

  test("when the phone can't, it says so, and trying again works", async () => {
    await openApp();
    await logIn(robin);
    secureStore.isShut = true;
    await start();
    expect(step()).toEqual({ at: "failed" });
    secureStore.isShut = false;
    await start();
    expect(now).toBeNull();
  });
});

describe("the phone wakes the app while it is closed", () => {
  const url = "https://questing.test";
  /** Robin saved one thing with no signal, and closed the app. */
  async function closeWithOne() {
    const phonePeople = createPeopleStore(countUnsent);
    await openApp({ phonePeople });
    const token = await logIn(robin);
    server.hasSignal = false;
    await save(fence);
    await settle();
    await screen.unmount();
    await settle();
    server.hasSignal = true;
    return { phonePeople, token };
  }
  const wake = async (people: PeopleStore) => {
    const found = findOutbox(people, url);
    await settle();
    return found;
  };

  test("it sends as them, with no screens, and two wake-ups share one outbox", async () => {
    const { phonePeople, token } = await closeWithOne();
    const outbox = await wake(phonePeople);
    if (!outbox) throw new Error("Nothing was found.");
    void sendAll(outbox);
    await settle();
    expect(server.ran).toEqual([expect.objectContaining({ token: `Bearer ${token}` })]);
    expect(await wake(phonePeople)).toBe(outbox);

    await openApp({ phonePeople });
    expect(have().outbox).not.toBe(outbox);
    expect(have().outbox.list()).toEqual([]);
    expect(await wake(phonePeople)).toBe(have().outbox);
  });

  test("screens that come meanwhile take over, and it runs once", async () => {
    const { phonePeople } = await closeWithOne();
    server.holds = true;
    const outbox = await wake(phonePeople);
    if (!outbox) throw new Error("Nothing was found.");
    void sendAll(outbox);
    await settle();
    await openApp({ phonePeople });
    server.letGo();
    await act(() => jest.advanceTimersByTimeAsync(60_000));
    expect(server.ran).toHaveLength(1);
    expect(have().outbox.list()).toEqual([]);
  });

  test("with nobody signed in there is nothing to send", async () => {
    await openApp();
    const first = await logIn(robin);
    await endOnServer(first);
    expect(await wake(createPeopleStore(countUnsent))).toBeNull();
  });

  test("a store that doesn't open fails this wake-up, and the next one tries again", async () => {
    const { phonePeople } = await closeWithOne();
    const open = jest.fn(phonePeople.open);
    open.mockResolvedValueOnce({ ok: false, why: "shut", cause: null });
    await expect(wake({ ...phonePeople, open })).rejects.toThrow("didn't open");
    expect(await wake({ ...phonePeople, open })).not.toBeNull();
    await openApp({ phonePeople });
  });

  test("when the app finds that nobody is in, it closes what the wake-up had open", async () => {
    const { phonePeople, token } = await closeWithOne();
    // No account was saved yet, so the app asks the server first, and no screens take over.
    secureStore.items.set(
      "session",
      JSON.stringify({
        session: { accountId: robin.accountId, sessionToken: token },
        account: null,
      }),
    );
    expect(await wake(phonePeople)).not.toBeNull();
    ended.add(token);
    await openApp({ phonePeople });
    expect(screen.getByRole("alert")).toHaveTextContent(/Your sign-in ended/);
    expect(await wake(phonePeople)).toBeNull();
  });

  test("once the server says the sign-in is over, nothing more goes", async () => {
    const { phonePeople, token } = await closeWithOne();
    ended.add(token);
    const outbox = await wake(phonePeople);
    if (!outbox) throw new Error("Nothing was found.");
    void sendAll(outbox);
    await settle();
    await act(() => jest.advanceTimersByTimeAsync(60_000));
    expect(server.ran).toEqual([]);
    await openApp({ phonePeople });
  });
});

test.each([
  ["older app", /^This is an older version/],
  ["shut", /can’t open what’s saved/],
] as const)("nothing opens when the store is: %s", async (why, words) => {
  const shut = { ok: false, why, cause: null } as const;
  await openApp({
    phonePeople: {
      tidy: () => Promise.resolve(),
      open: () => Promise.resolve(shut),
      lock: () => Promise.resolve(),
      wipe: () => Promise.reject(new Error("Shut")),
      toldThem: () => Promise.resolve(),
    },
  });
  await logIn(robin);
  expect(now).toBeNull();
  expect(screen.getByRole("header", { name: words })).toBeVisible();
  if (why === "older app") return;

  await tap("Start fresh");
  await tap("Start fresh");
  // It didn't work, so the same screen is back at its start.
  expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
  expect(now).toBeNull();
});

test("another sign-in starts from nothing, even straight after the last one", async () => {
  const people = createPeopleStore(() => Promise.resolve(0));
  const placeOf = ({ accountId }: Person): Place => ({
    at: "home",
    session: { accountId, sessionToken: `token of ${accountId}` },
    account: null,
  });
  const signInOf = (person: Person) => {
    const place = placeOf(person);
    const signIn = createSignIn({
      serverUrl: "https://questing.test",
      onKnown: jest.fn(),
      wipe: people.wipe,
      onSignedOut: jest.fn(),
    });
    return { ...signIn, getPlace: () => place };
  };
  const signedIn = (person: Person) => (
    <SignInContext value={signInOf(person)}>
      <SignedIn people={people} serverUrl="https://questing.test">
        <Screens />
      </SignedIn>
    </SignInContext>
  );
  const { rerender } = await render(signedIn(robin), { wrapper: ThemeProvider });
  await settle();
  expect(have().store.accountId).toBe(robin.accountId);
  await rerender(signedIn(wren));
  await settle();
  expect(have().store.accountId).toBe(wren.accountId);
});

describe("each part ends the sign-in, or asks for a newer app", () => {
  const ways: [string, () => Promise<unknown>][] = [
    ["saved answers", () => have().reads.load("loadMyAccount", "{}")],
    ["the outbox", () => save(fence)],
    ["files", () => have().files.load(lawn)],
    ["a send", () => have().send("loadMyAccount", {})],
  ];

  test.each(ways)("%s: the sign-in is over", async (_name, use) => {
    await openApp();
    ended.add(await logIn(robin));
    await act(use);
    await settle();
    expect(now).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent(/Your sign-in ended/);
    expect(secureStore.items.has("session")).toBe(false);
  });

  test.each(ways)("%s: this app is too old", async (_name, use) => {
    await openApp();
    oldAppToken = await logIn(robin);
    await act(use);
    await settle();
    expect(now).toBeNull();
    expect(screen.getByRole("header", { name: /^Update Questing to keep going/ })).toBeVisible();
    expect(secureStore.items.has("session")).toBe(true);
  });
});
