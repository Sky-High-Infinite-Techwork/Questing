// Signing up and logging in with a phone code, from the welcome to a session.
import { usPhone } from "@questing/shared/fields";
import { useRef, useState } from "react";

import { Text } from "../../../theme/text";
import type { AccountActions } from "./account-actions";
import { CODE_LENGTH, CodeStep } from "./code-step";
import { type Details, DetailsStep } from "./details-step";
import { showPhone } from "./phone";
import { NEW_STEPS, type Notice, problem, StepFrame } from "./step-frame";
import { Welcome } from "./welcome";

interface Session {
  accountId: string;
  sessionToken: string;
}

interface Props {
  actions: AccountActions;
  /** True when this person was signed in and the server ended it. */
  hasEnded?: boolean;
  /**
   * Keeps the session and moves on. It must not reject. A new person still has steps to do, so it
   * gets their first name. For someone logging in that is null.
   */
  onSignedIn: (session: Session, newName: string | null) => Promise<void>;
}

/** Logging in is only the number and the code. */
const LOG_IN_STEPS = 2;

function missingFrom({ firstName, lastName, phone }: Details, isNew: boolean): string | null {
  if (isNew && !firstName.trim()) return "Add your first name";
  if (isNew && !lastName.trim()) return "Add your last name";
  if (phone.length < 10) return "Enter your 10-digit phone number";
  if (!usPhone.safeParse(phone).success) return "That number doesn’t look right. Check it again.";
  return null;
}

export function SignUp({ actions, hasEnded = false, onSignedIn }: Props) {
  const [step, setStep] = useState<"welcome" | "details" | "code">("welcome");
  const [isNew, setIsNew] = useState(true);
  const [details, setDetails] = useState<Details>({ firstName: "", lastName: "", phone: "" });
  const [code, setCode] = useState("");
  const [notice, setNotice] = useState<Notice | null>(null);
  const [waitingFor, setWaitingFor] = useState<"text" | "check" | null>(null);
  // State changes a moment after a tap. This stops a fast second tap from sending twice.
  const isWaiting = useRef(false);

  function goTo(next: typeof step) {
    setNotice(null);
    setStep(next);
  }

  function start(asNew: boolean) {
    setIsNew(asNew);
    goTo("details");
  }

  function goBack() {
    if (!isWaiting.current) goTo(step === "code" ? "details" : "welcome");
  }

  async function waitFor(what: "text" | "check", work: () => Promise<Notice | null>) {
    if (isWaiting.current) return;
    isWaiting.current = true;
    setNotice(null);
    setWaitingFor(what);
    setNotice(await work());
    isWaiting.current = false;
    setWaitingFor(null);
  }

  function textCode() {
    const { phone } = details;
    return waitFor("text", async () => {
      const answer = isNew
        ? await actions.requestSignUpCode(details)
        : await actions.requestLogInCode({ phone });
      if (!answer.ok) return problem(answer);
      setCode("");
      if (step === "code") {
        return { words: `New code sent to ${showPhone(phone)}`, isProblem: false };
      }
      setStep("code");
      return null;
    });
  }

  function checkCode(typed: string) {
    return waitFor("check", async () => {
      const answer = isNew
        ? await actions.signUp({ ...details, code: typed })
        : await actions.logIn({ phone: details.phone, code: typed });
      if (answer.ok) {
        await onSignedIn(answer.data, isNew ? details.firstName.trim() : null);
        return null;
      }
      if (answer.code === "wrong_code" || answer.code === "code_expired") setCode("");
      return problem(answer);
    });
  }

  if (step === "welcome") {
    return (
      <Welcome
        hasEnded={hasEnded}
        onStart={() => {
          start(true);
        }}
        onLogIn={() => {
          start(false);
        }}
      />
    );
  }

  const missing =
    step === "details"
      ? missingFrom(details, isNew)
      : code.length < CODE_LENGTH
        ? "Enter the 6-digit code"
        : null;
  const frame = {
    of: isNew ? NEW_STEPS : LOG_IN_STEPS,
    notice,
    onBack: goBack,
    button: {
      label: step === "details" && waitingFor ? "Sending…" : "Continue",
      isReady: missing === null,
      isBusy: waitingFor !== null,
      onPress: () => {
        if (missing !== null) setNotice({ words: missing, isProblem: true });
        else void (step === "details" ? textCode() : checkCode(code));
      },
    },
  };

  if (step === "details") {
    return (
      <StepFrame
        {...frame}
        at={1}
        title={isNew ? "Let’s get you set up" : "Welcome back"}
        about={
          isNew
            ? "Use your real name. It shows on your profile."
            : "Enter the phone number on your account. We’ll text you a code."
        }
      >
        <DetailsStep
          isNew={isNew}
          details={details}
          onChange={(change) => {
            if (isWaiting.current) return;
            setNotice(null);
            setDetails((current) => ({ ...current, ...change }));
          }}
        />
      </StepFrame>
    );
  }
  return (
    <StepFrame
      {...frame}
      at={2}
      title="Enter your code"
      about={
        <>
          We texted a 6-digit code to {showPhone(details.phone)}.{" "}
          <Text
            kind="label"
            color="accentText"
            accessibilityRole="link"
            onPress={goBack}
            suppressHighlighting
          >
            Change number
          </Text>
        </>
      }
    >
      <CodeStep
        code={code}
        isChecking={waitingFor === "check"}
        onChange={(typed) => {
          if (isWaiting.current) return;
          setNotice(null);
          setCode(typed);
          if (typed.length === CODE_LENGTH && typed !== code) void checkCode(typed);
        }}
        onResend={() => void textCode()}
      />
    </StepFrame>
  );
}
