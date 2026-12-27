import { type Account, type Saved } from "./phone-store";
import { createSignIn } from "./sign-in";

const mockPhone = { saved: null as Saved | null, isFull: false };
jest.mock("./phone-store", () => ({
  readSaved: () => Promise.resolve(mockPhone.saved),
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

const settle = () =>
  new Promise<void>((resolve) => {
    setImmediate(resolve);
  });

beforeEach(() => {
  Object.assign(mockPhone, { saved: null, isFull: false });
});

afterEach(() => {
  jest.restoreAllMocks();
});

test("a late answer for one person never signs out or shows up for the next", async () => {
  const waiting = holdServer();
  mockPhone.saved = { session: rowan, account: accountOf(rowan, "Rowan") };
  const signIn = createSignIn("https://questing.test");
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
  expect(signIn.getPlace()).toEqual({ at: "home", account });
  expect(mockPhone.saved).toEqual({ session: wren, account });
});

test("a new sign-in drops what was saved for the person before", async () => {
  mockPhone.saved = { session: rowan, account: accountOf(rowan, "Rowan") };
  const signIn = createSignIn("https://questing.test");
  await signIn.start(wren, "Wren");
  expect(mockPhone.saved).toEqual({ session: wren, account: null });
  expect(signIn.getPlace()).toEqual({ at: "onboarding", firstName: "Wren" });
});

test("a phone that can't save still lets the person in", async () => {
  mockPhone.isFull = true;
  const signIn = createSignIn("https://questing.test");
  await signIn.start(rowan, "Rowan");
  expect(signIn.getPlace()).toEqual({ at: "onboarding", firstName: "Rowan" });
});

test("nothing late brings back someone who was forgotten", async () => {
  const signIn = createSignIn("https://questing.test");
  await signIn.start(rowan, "Rowan");
  signIn.keepAccount(accountOf(rowan, "Rowan"));
  signIn.forget();
  signIn.keepAccount(accountOf(rowan, "Rowan"));
  await settle();
  expect(mockPhone.saved).toBeNull();
  expect(signIn.getPlace()).toEqual({ at: "welcome", hasEnded: false });
});
