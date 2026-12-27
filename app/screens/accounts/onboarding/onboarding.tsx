// Everything a new person answers after their code, from the home town to all set.
// The answers are kept while they go back and forth, and saved once, at the end.
import { useState } from "react";

import { useSpring } from "../../../theme/motion";
import type { FinishOnboarding, JoinWaitlist } from "../signup/account-actions";
import { type HomeArea, HomeAreaStep } from "../signup/home-area-step";
import { NEW_STEPS, problem, SharedProgress } from "../signup/step-frame";
import { AllSet } from "./all-set";
import { type Contact, ContactStep } from "./contact-step";
import { type Allowed, type AskPermission, PermissionsStep } from "./permissions-step";
import { PromiseStep } from "./promise-step";
import { type Goals, WorkStep } from "./work-step";

interface Props {
  firstName: string;
  joinWaitlist: JoinWaitlist;
  finishOnboarding: FinishOnboarding;
  ask: AskPermission;
  /** Opens Home. */
  onStart: () => void;
}

const steps = ["area", "work", "contact", "promise", "permissions", "all set"] as const;

/** Name and code come first. */
const STEPS_BEFORE = 2;

export function Onboarding(props: Props) {
  const [at, setAt] = useState(0);
  // Kept here, so the line moves on from the last step.
  const progress = useSpring((STEPS_BEFORE + at + 1) / NEW_STEPS, STEPS_BEFORE / NEW_STEPS);
  return (
    <SharedProgress value={progress}>
      <Step {...props} at={at} setAt={setAt} />
    </SharedProgress>
  );
}

/** Whichever step is open. It keeps every answer. */
function Step({ at, setAt, ...props }: Props & { at: number; setAt: (at: number) => void }) {
  const [area, setArea] = useState<HomeArea | null>(null);
  const [goals, setGoals] = useState<Goals>({ findsWork: false, postsQuests: false, jobTypes: [] });
  const [contact, setContact] = useState<Contact>({ name: "", phone: "", relationship: null });
  const [isContactSkipped, setIsContactSkipped] = useState(false);
  const [promised, setPromised] = useState<string[]>([]);
  const [allowed, setAllowed] = useState<Allowed>({ location: null, notifications: null });

  const move = {
    onBack: () => {
      setAt(at - 1);
    },
    onNext: () => {
      setAt(at + 1);
    },
  };
  const { relationship } = contact;
  const emergencyContact =
    isContactSkipped || relationship === null
      ? null
      : { name: contact.name.trim(), phone: contact.phone, relationship };

  if (area === null || steps[at] === "area") {
    return (
      <HomeAreaStep
        joinWaitlist={props.joinWaitlist}
        picked={area}
        onPicked={(picked) => {
          setArea(picked);
          move.onNext();
        }}
      />
    );
  }

  switch (steps[at]) {
    case "work":
      return (
        <WorkStep
          {...move}
          goals={goals}
          onChange={(change) => {
            setGoals((current) => ({ ...current, ...change }));
          }}
        />
      );
    case "contact":
      return (
        <ContactStep
          {...move}
          contact={contact}
          onChange={(change) => {
            setContact((current) => ({ ...current, ...change }));
          }}
          onNext={() => {
            setIsContactSkipped(false);
            move.onNext();
          }}
          onSkip={() => {
            setIsContactSkipped(true);
            move.onNext();
          }}
        />
      );
    case "promise":
      return <PromiseStep {...move} promised={promised} onChange={setPromised} />;
    case "permissions":
      return (
        <PermissionsStep
          ask={props.ask}
          allowed={allowed}
          onChange={(change) => {
            setAllowed((current) => ({ ...current, ...change }));
          }}
          onBack={move.onBack}
          onNext={async () => {
            const answer = await props.finishOnboarding({
              ...area,
              ...goals,
              jobTypes: goals.findsWork ? goals.jobTypes : [],
              emergencyContact,
              promiseAccepted: true,
            });
            if (!answer.ok) return problem(answer);
            move.onNext();
            return null;
          }}
        />
      );
    default:
      return (
        <AllSet
          firstName={props.firstName}
          area={area}
          goals={goals}
          contactName={emergencyContact?.name ?? null}
          onStart={props.onStart}
        />
      );
  }
}
