import type { ActionInput } from "@questing/shared/action";
import type { requestSignUpCode } from "@questing/shared/actions/accounts";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { AccessibilityInfo, BackHandler } from "react-native";

import { ThemeProvider } from "../../../theme/theme";
import type { AccountActions } from "./account-actions";
import { SignUp } from "./sign-up";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);

const session = { accountId: "0b4a2f0e-7d0f-4d5e-9d0c-3f6f5f0a1b2c", sessionToken: "secret" };
const codeSent = { ok: true, data: { expiresAt: "2027-01-04T19:00:00Z" } } as const;
const signedIn = { ok: true, data: session } as const;
const noSignal = { ok: false, code: "no_signal", message: "No answer." } as const;
const wrongCode = { ok: false, code: "wrong_code", message: "That code is not right." } as const;

const phone = "3075550148";

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(true);
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

async function open() {
  const actions = {
    requestSignUpCode: jest.fn<
      ReturnType<AccountActions["requestSignUpCode"]>,
      [ActionInput<typeof requestSignUpCode>]
    >(() => Promise.resolve(codeSent)),
    signUp: jest.fn<ReturnType<AccountActions["signUp"]>, Parameters<AccountActions["signUp"]>>(
      () => Promise.resolve(signedIn),
    ),
    requestLogInCode: jest.fn<
      ReturnType<AccountActions["requestLogInCode"]>,
      Parameters<AccountActions["requestLogInCode"]>
    >(() => Promise.resolve(codeSent)),
    logIn: jest.fn<ReturnType<AccountActions["logIn"]>, Parameters<AccountActions["logIn"]>>(() =>
      Promise.resolve(signedIn),
    ),
  };
  const onSignedIn = jest.fn(() => Promise.resolve());
  await render(
    <ThemeProvider>
      <SignUp actions={actions} onSignedIn={onSignedIn} />
    </ThemeProvider>,
  );
  return { actions, onSignedIn };
}

const tap = (name: string) => fireEvent.press(screen.getByRole("button", { name }));
const type = (label: string, words: string) =>
  fireEvent.changeText(screen.getByLabelText(label), words);

async function openDetails() {
  const app = await open();
  await tap("Get started");
  await type("First name", "Rowan");
  await type("Last name", "Ellis");
  await type("Mobile number", phone);
  return app;
}

async function openCode() {
  const app = await openDetails();
  await tap("Continue");
  return app;
}

async function openLogInCode() {
  const app = await open();
  await tap("I already have an account");
  await type("Mobile number", phone);
  await tap("Continue");
  return app;
}

/** An answer that waits until the test lets it through. */
function held<T>(answer: T) {
  let release = () => {};
  const promise = new Promise<T>((resolve) => {
    release = () => {
      resolve(answer);
    };
  });
  return { promise, release };
}

test("the welcome shows no terms until Skyy signs them off", async () => {
  await open();
  expect(screen.getByText("Waiting for sign-off")).toBeOnTheScreen();
  expect(screen.queryByText(/you agree/)).toBeNull();
});

test("a new person signs up with their name, number and code", async () => {
  const { actions, onSignedIn } = await openDetails();
  expect(screen.getByRole("header", { name: "Let’s get you set up" })).toBeVisible();
  expect(screen.getByText("Step 1 of 7")).toBeVisible();
  await tap("Continue");
  expect(actions.requestSignUpCode).toHaveBeenCalledWith({
    firstName: "Rowan",
    lastName: "Ellis",
    phone,
  });
  expect(screen.getByRole("header", { name: "Enter your code" })).toBeVisible();
  expect(screen.getByText("Step 2 of 7")).toBeVisible();
  expect(screen.getByText(/We texted a 6-digit code to \(307\) 555-0148\./)).toBeVisible();
  await type("6-digit code", "482913");
  expect(actions.signUp).toHaveBeenCalledWith({
    firstName: "Rowan",
    lastName: "Ellis",
    phone,
    code: "482913",
  });
  expect(onSignedIn).toHaveBeenCalledWith(session, "Rowan");
});

test("each box's name is bigger than 12, so it is easy to read", async () => {
  await openDetails();
  for (const name of ["First name", "Last name", "Mobile number"]) {
    expect(screen.getByText(name)).toHaveStyle({ fontSize: 13 });
  }
});

test("a person with an account logs in with only their number and code", async () => {
  const { actions, onSignedIn } = await open();
  await tap("I already have an account");
  expect(screen.getByRole("header", { name: "Welcome back" })).toBeVisible();
  expect(screen.getByText("Step 1 of 2")).toBeVisible();
  expect(screen.queryByLabelText("First name")).toBeNull();
  await type("Mobile number", phone);
  await tap("Continue");
  expect(actions.requestLogInCode).toHaveBeenCalledWith({ phone });
  await type("6-digit code", "482913");
  expect(actions.logIn).toHaveBeenCalledWith({ phone, code: "482913" });
  expect(onSignedIn).toHaveBeenCalledWith(session, null);
  expect(actions.requestSignUpCode).not.toHaveBeenCalled();
  expect(actions.signUp).not.toHaveBeenCalled();
});

test.each([
  ["First name", "  ", "Add your first name"],
  ["Last name", "", "Add your last name"],
  ["Mobile number", "307555", "Enter your 10-digit phone number"],
  ["Mobile number", "1234567890", "Enter your 10-digit phone number"],
  ["Mobile number", "3071550148", "That number doesn’t look right. Check it again."],
])("%s as '%s' asks for a fix and sends nothing", async (label, words, notice) => {
  const { actions } = await openDetails();
  await type(label, words);
  await tap("Continue");
  expect(screen.getByText(notice)).toBeVisible();
  expect(actions.requestSignUpCode).not.toHaveBeenCalled();
  await type(label, "a change");
  expect(screen.queryByText(notice)).toBeNull();
});

test.each([
  ["3", "3"],
  ["3075", "(307) 5"],
  ["3075550", "(307) 555-0"],
  ["+1 (307) 555-0148", "(307) 555-0148"],
  ["307.555.0148 99", "(307) 555-0148"],
])("a number typed as '%s' reads '%s'", async (typed, shown) => {
  await openDetails();
  await type("Mobile number", typed);
  expect(screen.getByLabelText("Mobile number")).toHaveDisplayValue(shown);
});

test("no signal keeps what was typed, and Continue tries again", async () => {
  const { actions } = await openDetails();
  actions.requestSignUpCode.mockResolvedValueOnce(noSignal);
  await tap("Continue");
  expect(screen.getByText("That didn’t send. Nothing was lost. Try again.")).toBeVisible();
  expect(screen.getByLabelText("First name")).toHaveDisplayValue("Rowan");
  await tap("Continue");
  expect(screen.getByRole("header", { name: "Enter your code" })).toBeVisible();
});

test("a number that is taken stays on the form, with the server's words", async () => {
  const { actions } = await openDetails();
  const message = "That number already has an account. Log in instead.";
  actions.requestSignUpCode.mockResolvedValueOnce({ ok: false, code: "number_taken", message });
  await tap("Continue");
  expect(screen.getByText(message)).toBeVisible();
  await tap("Back");
  await tap("I already have an account");
  expect(screen.queryByText(message)).toBeNull();
  expect(screen.getByLabelText("Mobile number")).toHaveDisplayValue("(307) 555-0148");
});

test.each([
  ["signing up", openCode, "signUp"],
  ["logging in", openLogInCode, "logIn"],
] as const)("a wrong code while %s clears the boxes to type again", async (_, openIt, action) => {
  const { actions, onSignedIn } = await openIt();
  actions[action].mockResolvedValueOnce(wrongCode);
  await type("6-digit code", "111111");
  expect(screen.getByText(wrongCode.message)).toBeVisible();
  expect(screen.getByLabelText("6-digit code")).toHaveDisplayValue("");
  expect(onSignedIn).not.toHaveBeenCalled();
  await type("6-digit code", "482913");
  expect(onSignedIn).toHaveBeenCalledTimes(1);
});

test("a code that did not send stays, and Continue sends it again", async () => {
  const { actions, onSignedIn } = await openCode();
  actions.signUp.mockResolvedValueOnce(noSignal);
  await type("6-digit code", "482 913");
  expect(screen.getByLabelText("6-digit code")).toHaveDisplayValue("482913");
  await tap("Continue");
  expect(actions.signUp).toHaveBeenCalledTimes(2);
  expect(onSignedIn).toHaveBeenCalledTimes(1);
});

test("pasted words don't stay in the code box", async () => {
  await openCode();
  const box = () => screen.getByLabelText("6-digit code");
  await fireEvent(box(), "focus");
  await type("6-digit code", "code");
  expect(box()).toHaveDisplayValue("");
  await type("6-digit code", "code 482");
  expect(box()).toHaveDisplayValue("482");
});

test("Continue with part of a code asks for the rest", async () => {
  const { actions } = await openCode();
  await type("6-digit code", "4829");
  await tap("Continue");
  expect(screen.getByText("Enter the 6-digit code")).toBeVisible();
  expect(actions.signUp).not.toHaveBeenCalled();
});

test("a new code can be sent, and it clears the old one", async () => {
  const { actions } = await openCode();
  await type("6-digit code", "48");
  await tap("Send a new code");
  expect(actions.requestSignUpCode).toHaveBeenCalledTimes(2);
  expect(screen.getByText("New code sent to (307) 555-0148")).toBeVisible();
  expect(screen.getByLabelText("6-digit code")).toHaveDisplayValue("");
});

test("Change number goes back to the form with everything still there", async () => {
  await openCode();
  await fireEvent.press(screen.getByRole("link", { name: "Change number" }));
  expect(screen.getByLabelText("First name")).toHaveDisplayValue("Rowan");
  expect(screen.getByLabelText("Mobile number")).toHaveDisplayValue("(307) 555-0148");
});

test("a fast second tap texts only one code, and nothing changes while it sends", async () => {
  const { actions } = await openDetails();
  const answer = held(codeSent);
  actions.requestSignUpCode.mockReturnValueOnce(answer.promise);
  await tap("Continue");
  expect(screen.getByRole("button", { name: "Sending…" })).toBeBusy();
  await tap("Sending…");
  await type("Mobile number", "2085550199");
  await tap("Back");
  expect(screen.getByLabelText("Mobile number")).toHaveDisplayValue("(307) 555-0148");
  await act(async () => {
    answer.release();
    await answer.promise;
  });
  expect(actions.requestSignUpCode).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("header", { name: "Enter your code" })).toBeVisible();
});

test("it stays busy until the session is kept, so the code is not used twice", async () => {
  const { actions, onSignedIn } = await openCode();
  const kept = held(undefined);
  onSignedIn.mockReturnValueOnce(kept.promise);
  await type("6-digit code", "482913");
  expect(screen.getByText("Checking your code")).toBeVisible();
  await tap("Continue");
  expect(actions.signUp).toHaveBeenCalledTimes(1);
  await act(async () => {
    kept.release();
    await kept.promise;
  });
  expect(screen.queryByText("Checking your code")).toBeNull();
});

test("Android's back button goes one step back, and leaves the app from the welcome", async () => {
  const listen = jest.spyOn(BackHandler, "addEventListener");
  await open();
  expect(listen).not.toHaveBeenCalled();
  await tap("I already have an account");
  await type("Mobile number", phone);
  await tap("Continue");
  const pressBack = () =>
    act(() => {
      expect(listen.mock.lastCall?.[1]({ timeStamp: 0 } as never)).toBe(true);
    });
  await pressBack();
  expect(screen.getByRole("header", { name: "Welcome back" })).toBeVisible();
  await pressBack();
  expect(screen.getByRole("button", { name: "Get started" })).toBeVisible();
});

test("an iPhone's screen reader hears each problem, even the same one twice", async () => {
  const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockClear();
  await open();
  await tap("Get started");
  await tap("Continue");
  await tap("Continue");
  expect(announce.mock.calls).toEqual([["Add your first name"], ["Add your first name"]]);
});

// The taps on the phones look at a box by its name here, so a name elsewhere on the screen never counts.
test("each box has the name that the phone taps look for", async () => {
  await openDetails();
  expect(screen.getByTestId("first-name")).toBe(screen.getByLabelText("First name"));
  expect(screen.getByTestId("last-name")).toBe(screen.getByLabelText("Last name"));
  expect(screen.getByTestId("mobile-number")).toBe(screen.getByLabelText("Mobile number"));
  await tap("Continue");
  expect(screen.getByTestId("code")).toBe(screen.getByLabelText("6-digit code"));
});
