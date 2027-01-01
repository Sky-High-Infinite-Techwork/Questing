import { type Account, type Saved } from "./phone-store";
import { createSignIn, type SignIn } from "./sign-in";

const mockPhone = { saved: null as Saved | null, isFull: false, isShut: false };
jest.mock("./phone-store", () => ({
  readSaved: () =>
    mockPhone.isShut ? Promise.reject(new Error("Shut")) : Promise.resolve(mockPhone.saved),
  writeSaved: (saved: Saved | null) => {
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
/** Like the app starting again: only what the phone kept is still there. */
const newSignIn = () => createSignIn({ serverUrl: "https://questing.test", onKnown: known });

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
});

afterEach(() => {
  jest.restoreAllMocks();
  known.mockClear();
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
