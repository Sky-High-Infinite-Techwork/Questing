// Signing up and logging in with a phone code, from the welcome to a session.
import { usPhone } from "@questing/shared/fields";
import { useEffect, useRef, useState } from "react";
import { BackHandler } from "react-native";

import { Text } from "../../../theme/text";
import type { AccountActions } from "./account-actions";
import { CODE_LENGTH, CodeStep } from "./code-step";
import { type Details, DetailsStep } from "./details-step";
import { showPhone } from "./phone";
import { type Notice, StepFrame } from "./step-frame";
import { Welcome } from "./welcome";

interface Session {
  accountId: string;
  sessionToken: string;
}

interface Props {
  actions: AccountActions;
  /** Keeps the session and moves on. It must not reject. A new person still has steps to do. */
  onSignedIn: (session: Session, isNew: boolean) => Promise<void>;
}

/** Everything a new person does, up to the two permissions. Logging in is only the first two. */
const NEW_STEPS = 8;
const LOG_IN_STEPS = 2;

function missingFrom({ firstName, lastName, phone }: Details, isNew: boolean): string | null {
  if (isNew && !firstName.trim()) return "Add your first name";
  if (isNew && !lastName.trim()) return "Add your last name";
  if (phone.length < 10) return "Enter your 10-digit phone number";
  if (!usPhone.safeParse(phone).success) return "That number doesn’t look right. Check it again.";
  return null;
}

export function SignUp({ actions, onSignedIn }: Props) {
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

  useEffect(() => {
    if (step === "welcome") return;
    const press = BackHandler.addEventListener("hardwareBackPress", () => {
      goBack();
      return true;
    });
    return () => {
      press.remove();
    };
  });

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
        await onSignedIn(answer.data, isNew);
        return null;
      }
      if (answer.code === "wrong_code" || answer.code === "code_expired") setCode("");
      return problem(answer);
    });
  }

  if (step === "welcome") {
    return (
      <Welcome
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
    isReady: missing === null,
    isBusy: waitingFor !== null,
    onBack: goBack,
    onContinue: () => {
      if (missing !== null) setNotice({ words: missing, isProblem: true });
      else void (step === "details" ? textCode() : checkCode(code));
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
            ? "Use your real name. It shows on your profile with your ID verified badge."
            : "Enter the phone number on your account. We’ll text you a code."
        }
        buttonLabel={waitingFor ? "Sending…" : "Continue"}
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
      buttonLabel="Continue"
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

function problem(failure: { code: string; message: string }): Notice {
  const words =
    failure.code === "no_signal"
      ? "That didn’t send. Nothing was lost. Try again."
      : failure.message;
  return { words, isProblem: true };
}
