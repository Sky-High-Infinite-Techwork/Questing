import { keepEndKey, readKeysToEnd } from "../store/end-keys";
import { secureStore } from "../store/fake-secure-store";
import type { Account, writeSaved } from "./phone-store";
import { createSignIn, type SignIn } from "./sign-in";

type Kept = Parameters<typeof writeSaved>[0];
jest.mock("expo-secure-store", () => jest.requireActual<object>("../store/fake-secure-store"));
const mockPhone = { saved: null as Kept, isFull: false, isShut: false };
jest.mock("./phone-store", () => ({
  readSaved: () =>
    mockPhone.isShut ? Promise.reject(new Error("Shut")) : Promise.resolve(mockPhone.saved),
  writeSaved: (saved: Kept) => {
    if (mockPhone.isFull) return Promise.reject(new Error("Full"));
    mockPhone.saved = saved;
    return Promise.resolve();
  },
}));

const rowan = { accountId: "5f0c2f3e-7f0b-4a55-9d55-0f6b0c1d2e3f", sessionToken: "rowan-token" };
const wren = { accountId: "0b4a2f0e-7d0f-4d5e-9d0c-3f6f5f0a1b2c", sessionToken: "wren-token" };
const accountOf = ({ accountId }: { accountId: string }, firstName: string): Account => ({
  accountId,
  firstName,
  town: "Afton",
  findsWork: true,
  postsQuests: false,
  isIdVerified: false,
});
const ended = { ok: false, code: "not_signed_in", message: "Please sign in and try again." };

const tooOld = { ok: false, code: "update_needed", message: "Update the app." };

const known = jest.fn();
const wipe = jest.fn((_accountId: string) => Promise.resolve());
const onSignedOut = jest.fn();
/** Like the app starting again: only what the phone kept is still there. */
const newSignIn = () =>
  createSignIn({ serverUrl: "https://questing.test", onKnown: known, wipe, onSignedOut });

/** Holds every request until the test answers it. */
function holdServer() {
  const waiting: { token: string | undefined; reply: (answer: unknown) => void }[] = [];
  jest.spyOn(globalThis, "fetch").mockImplementation(
    (_url, sent) =>
      new Promise((resolve) => {
        waiting.push({
          token: (sent?.headers as Record<string, string>).Authorization,
          reply: (answer) => {
            resolve({ text: () => Promise.resolve(JSON.stringify(answer)) } as Response);
          },
        });
      }),
  );
  return waiting;
}

/** The sign-in that is open now. */
function openSession(signIn: SignIn) {
  const place = signIn.getPlace();
  if (place.at !== "home") throw new Error("Nobody is on Home.");
  return place.session;
}

const settle = () =>
  new Promise<void>((resolve) => {
    setImmediate(resolve);
  });

beforeEach(() => {
  Object.assign(mockPhone, { saved: null, isFull: false, isShut: false });
  secureStore.items.clear();
  secureStore.isShut = false;
});

afterEach(() => {
  jest.restoreAllMocks();
  known.mockClear();
  wipe.mockClear();
  onSignedOut.mockClear();
});

test("a late answer for one person never signs out or shows up for the next", async () => {
  const waiting = holdServer();
  mockPhone.saved = { session: rowan, account: accountOf(rowan, "Rowan") };
  const signIn = newSignIn();
  await signIn.open();
  const lateEnd = signIn.send("loadMyAccount", {});
  signIn.onboarded(); // Loads Rowan's account.
  await settle();
  signIn.forget();
  const started = signIn.start(wren, null);
  await settle();
  expect(waiting.map(({ token }) => token)).toEqual([
    "Bearer rowan-token",
    "Bearer rowan-token",
    "Bearer wren-token",
  ]);
  waiting[0]?.reply(ended);
  waiting[1]?.reply({ ok: true, data: accountOf(rowan, "Rowan") });
  await lateEnd;
  await settle();
  const account = accountOf(wren, "Wren");
  waiting[2]?.reply({ ok: true, data: account });
  await started;
  await settle();
  expect(signIn.getPlace()).toEqual({ at: "home", session: wren, account });
  expect(mockPhone.saved).toEqual({ session: wren, account });
});

test("a new sign-in drops what was saved for the person before", async () => {
  mockPhone.saved = { session: rowan, account: accountOf(rowan, "Rowan") };
  const signIn = newSignIn();
  await signIn.start(wren, "Wren");
  expect(mockPhone.saved).toEqual({ session: wren, account: null });
  expect(signIn.getPlace()).toEqual({ at: "onboarding", firstName: "Wren" });
});

test("nobody gets in until the phone has saved their sign-in", async () => {
  mockPhone.isFull = true;
  const signIn = newSignIn();
  await signIn.start(rowan, "Rowan");
  expect(signIn.getPlace()).toEqual({ at: "stuck", why: "not saved" });
  await signIn.tryAgain();
  expect(signIn.getPlace()).toEqual({ at: "stuck", why: "not saved" });

  const restarted = newSignIn();
  await restarted.open();
  expect(restarted.getPlace()).toEqual({ at: "welcome", hasEnded: false });

  mockPhone.isFull = false;
  await signIn.tryAgain();
  expect(signIn.getPlace()).toEqual({ at: "onboarding", firstName: "Rowan" });
  expect(mockPhone.saved).toEqual({ session: rowan, account: null });
});

test("two taps on Try again save once, so nothing starts over", async () => {
  mockPhone.isFull = true;
  const signIn = newSignIn();
  await signIn.start(rowan, "Rowan");
  mockPhone.isFull = false;
  const shown = jest.fn();
  signIn.subscribe(shown);
  await Promise.all([signIn.tryAgain(), signIn.tryAgain()]);
  expect(shown).toHaveBeenCalledTimes(1);
});

test("nobody else can sign in until the phone has forgotten the last person", async () => {
  mockPhone.saved = { session: rowan, account: accountOf(rowan, "Rowan") };
  const signIn = newSignIn();
  await signIn.open();
  mockPhone.isFull = true;
  signIn.end(openSession(signIn));
  expect(signIn.getPlace()).toEqual({ at: "opening", isLoading: false });
  await settle();
  expect(signIn.getPlace()).toEqual({ at: "stuck", why: "not closed" });
  await signIn.tryAgain();
  expect(signIn.getPlace()).toEqual({ at: "stuck", why: "not closed" });

  // The phone still has Rowan, so a restart can only open as Rowan.
  const restarted = newSignIn();
  await restarted.open();
  expect(restarted.getPlace()).toMatchObject({ at: "home", session: rowan });

  mockPhone.isFull = false;
  await signIn.tryAgain();
  expect(signIn.getPlace()).toEqual({ at: "welcome", hasEnded: true });
  expect(mockPhone.saved).toBeNull();
});

test("the end of an older sign-in changes nothing for the one in use", async () => {
  mockPhone.saved = { session: rowan, account: accountOf(rowan, "Rowan") };
  const signIn = newSignIn();
  await signIn.open();
  const first = openSession(signIn);
  signIn.forget();
  await settle();
  // The same person, with the same token even. It is still another sign-in.
  await signIn.start({ ...rowan }, "Rowan");
  signIn.end(first);
  await settle();
  expect(signIn.getPlace()).toEqual({ at: "onboarding", firstName: "Rowan" });
  expect(mockPhone.saved).not.toBeNull();
});

test("tapping Try again and Log in again together never brings the last person back", async () => {
  const waiting = holdServer();
  for (const order of ["retry first", "forget first"]) {
    mockPhone.saved = { session: rowan, account: accountOf(rowan, "Rowan") };
    mockPhone.isShut = true;
    const signIn = newSignIn();
    await signIn.open();
    expect(signIn.getPlace()).toEqual({ at: "stuck", why: "store shut" });
    mockPhone.isShut = false;
    if (order === "retry first") void signIn.tryAgain();
    signIn.forget();
    if (order === "forget first") void signIn.tryAgain();
    await settle();
    expect(signIn.getPlace()).toEqual({ at: "welcome", hasEnded: false });
    expect(mockPhone.saved).toBeNull();
    const asked = signIn.send("requestLogInCode", { phone: "+13075550148" });
    await settle();
    const request = waiting.pop();
    expect(request).toMatchObject({ token: undefined });
    request?.reply(ended); // Unanswered, its timer would run on after the test.
    await asked;
  }
});

test("says who is signed in once, as soon as the phone does", async () => {
  mockPhone.saved = { session: rowan, account: accountOf(rowan, "Rowan") };
  mockPhone.isShut = true;
  const signIn = newSignIn();
  await signIn.open();
  expect(known).not.toHaveBeenCalled();
  mockPhone.isShut = false;
  await signIn.tryAgain();
  signIn.forget();
  await settle();
  expect(known.mock.calls).toEqual([[rowan.accountId]]);

  await newSignIn().open();
  expect(known).toHaveBeenLastCalledWith(null);
});

test("nothing late brings back someone who was forgotten", async () => {
  const signIn = newSignIn();
  await signIn.start(rowan, "Rowan");
  signIn.keepAccount(accountOf(rowan, "Rowan"));
  signIn.forget();
  signIn.keepAccount(accountOf(rowan, "Rowan"));
  await settle();
  expect(mockPhone.saved).toBeNull();
  expect(signIn.getPlace()).toEqual({ at: "welcome", hasEnded: false });
});

test("only the sign-in in use can say that the app is too old", async () => {
  const waiting = holdServer();
  mockPhone.saved = { session: rowan, account: accountOf(rowan, "Rowan") };
  const signIn = newSignIn();
  await signIn.open();
  const late = signIn.send("loadMyAccount", {});
  await settle();
  signIn.forget();
  await settle();
  waiting[0]?.reply(tooOld);
  await late;
  expect(signIn.getPlace()).toEqual({ at: "welcome", hasEnded: false });

  const asked = signIn.send("requestLogInCode", { phone: "+13075550148" });
  await settle();
  waiting[1]?.reply(tooOld);
  await asked;
  expect(signIn.getPlace()).toEqual({ at: "update needed", isSignedIn: false });
});

test("an answer that nobody is signed in says nothing to someone who isn't", async () => {
  const waiting = holdServer();
  const signIn = newSignIn();
  await signIn.open();
  const asked = signIn.send("requestLogInCode", { phone: "+13075550148" });
  await settle();
  waiting[0]?.reply(ended);
  await asked;
  await settle();
  expect(signIn.getPlace()).toEqual({ at: "welcome", hasEnded: false });
});

test("once the app is too old, a late tap on Try again does nothing", async () => {
  const waiting = holdServer();
  mockPhone.saved = { session: rowan, account: null };
  const signIn = newSignIn();
  const opened = signIn.open();
  await settle();
  const other = signIn.send("loadMyAccount", {});
  await settle();
  waiting[0]?.reply({ ok: false, code: "server_error", message: "Try again." });
  await opened;
  expect(signIn.getPlace()).toEqual({ at: "stuck", why: "failed" });
  waiting[1]?.reply(tooOld);
  await other;
  await signIn.tryAgain();
  expect(signIn.getPlace()).toEqual({ at: "update needed", isSignedIn: true });
});

test("a load the app is too old for never looks like one that failed", async () => {
  const waiting = holdServer();
  mockPhone.saved = { session: rowan, account: null };
  const signIn = newSignIn();
  const opened = signIn.open();
  await settle();
  waiting[0]?.reply(tooOld);
  await opened;
  expect(signIn.getPlace()).toEqual({ at: "update needed", isSignedIn: true });
  expect(mockPhone.saved).toEqual({ session: rowan, account: null });
});

describe("signing out", () => {
  const account = accountOf(rowan, "Rowan");
  const open = async () => {
    mockPhone.saved = { session: rowan, account };
    await keepEndKey("rowan-key");
    const signIn = newSignIn();
    await signIn.open();
    return signIn;
  };

  test("a tap twice signs out once, and the key waits for the server", async () => {
    const signIn = await open();
    expect(await Promise.all([signIn.signOut(), signIn.signOut()])).toEqual([true, true]);
    await settle();
    expect(signIn.getPlace()).toEqual({ at: "welcome", hasEnded: false });
    expect(mockPhone.saved).toBeNull();
    expect(wipe.mock.calls).toEqual([[rowan.accountId]]);
    expect(await readKeysToEnd()).toEqual(["rowan-key"]);
    expect(onSignedOut).toHaveBeenCalledTimes(1);
  });

  test("when the phone can't note it, they stay signed in and nothing is deleted", async () => {
    const signIn = await open();
    mockPhone.isFull = true;
    expect(await signIn.signOut()).toBe(false);
    expect(signIn.getPlace()).toMatchObject({ at: "home", session: rowan });
    expect(wipe).not.toHaveBeenCalled();
    expect(await readKeysToEnd()).toEqual([]);
    mockPhone.isFull = false;
    expect(await signIn.signOut()).toBe(true);
  });

  test("the next start finishes what stopped half way, and nobody gets in before", async () => {
    const signIn = await open();
    wipe.mockRejectedValueOnce(new Error("Still here"));
    await signIn.signOut();
    await settle();
    expect(signIn.getPlace()).toEqual({ at: "stuck", why: "not closed" });
    expect(mockPhone.saved).toEqual({ leaving: rowan.accountId });
    expect(onSignedOut).not.toHaveBeenCalled();

    wipe.mockClear();
    known.mockClear();
    const restarted = newSignIn();
    await restarted.open();
    expect(restarted.getPlace()).toEqual({ at: "welcome", hasEnded: false });
    expect(wipe.mock.calls).toEqual([[rowan.accountId]]);
    expect(known.mock.calls).toEqual([[null]]);
    expect(mockPhone.saved).toBeNull();
  });

  test("Log in again finishes it too, when the phone couldn't say who was here", async () => {
    await open();
    for (const isShutStill of [false, true]) {
      mockPhone.saved = { leaving: rowan.accountId };
      mockPhone.isShut = true;
      const signIn = newSignIn();
      await signIn.open();
      expect(signIn.getPlace()).toEqual({ at: "stuck", why: "store shut" });
      mockPhone.isShut = isShutStill;
      signIn.forget();
      expect(signIn.getPlace()).toEqual({ at: "opening", isLoading: false });
      await settle();
      expect(signIn.getPlace()).toEqual({ at: "welcome", hasEnded: false });
      expect(mockPhone.saved).toBeNull();
      // A phone that still can't say who it was can only forget them. Old folders go after 30 days.
      expect(wipe.mock.calls).toEqual([[rowan.accountId]]);
      expect(await readKeysToEnd()).toEqual(["rowan-key"]);
    }
  });

  test("the server ending the sign-in meanwhile still deletes everything", async () => {
    for (const isFull of [false, true]) {
      const signIn = await open();
      const session = openSession(signIn);
      mockPhone.isFull = isFull;
      const signedOut = signIn.signOut();
      signIn.end(session);
      expect(await signedOut).toBe(true);
      await settle();
      mockPhone.isFull = false;
      if (isFull) await signIn.tryAgain();
      expect(signIn.getPlace()).toEqual({ at: "welcome", hasEnded: false });
      expect(mockPhone.saved).toBeNull();
    }
    expect(wipe).toHaveBeenCalledWith(rowan.accountId);
  });

  test("the server ending it meanwhile never loses the note before all is deleted", async () => {
    const signIn = await open();
    wipe.mockRejectedValueOnce(new Error("Still here"));
    const signedOut = signIn.signOut();
    signIn.end(openSession(signIn));
    await signedOut;
    await settle();
    expect(mockPhone.saved).toEqual({ leaving: rowan.accountId });
    expect(signIn.getPlace()).toEqual({ at: "stuck", why: "not closed" });
  });

  test("a fresh account that comes meanwhile doesn't undo it", async () => {
    const signIn = await open();
    wipe.mockRejectedValueOnce(new Error("Still here"));
    const signedOut = signIn.signOut();
    signIn.keepAccount(account);
    await signedOut;
    await settle();
    expect(mockPhone.saved).toEqual({ leaving: rowan.accountId });
  });
});

test("a new sign-in keeps its end key apart, and nobody gets in without one kept", async () => {
  const signIn = newSignIn();
  await keepEndKey("old-key");
  secureStore.isShut = true;
  await signIn.start({ ...wren, endKey: "wren-key" }, "Wren");
  expect(signIn.getPlace()).toEqual({ at: "stuck", why: "not saved" });
  secureStore.isShut = false;
  await signIn.tryAgain();
  expect(mockPhone.saved).toEqual({ session: wren, account: null });
  // The sign-in before was never signed out, so the server hears that it is over.
  expect(await readKeysToEnd()).toEqual(["old-key"]);
  // Nor does the key come along the next time the sign-in is saved.
  signIn.keepAccount(accountOf(wren, "Wren"));
  await settle();
  expect(mockPhone.saved).toEqual({ session: wren, account: accountOf(wren, "Wren") });
});

test("a new sign-in with no end key still ends the one before", async () => {
  await keepEndKey("old-key");
  await newSignIn().start(wren, "Wren");
  expect(await readKeysToEnd()).toEqual(["old-key"]);
});
