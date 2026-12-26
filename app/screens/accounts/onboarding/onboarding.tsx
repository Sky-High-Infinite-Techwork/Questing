// Everything a new person answers after their code, from the home town to all set.
// The answers are kept while they go back and forth, and saved once, at the end.
import { type ReactNode, useState } from "react";

import type { FinishOnboarding, JoinWaitlist } from "../signup/account-actions";
import { type HomeArea, HomeAreaStep } from "../signup/home-area-step";
import { problem } from "../signup/step-frame";
import { AllSet } from "./all-set";
import { type Contact, ContactStep } from "./contact-step";
import { type Allowed, type AskPermission, PermissionsStep } from "./permissions-step";
import { PromiseStep } from "./promise-step";
import { type Goals, WorkStep } from "./work-step";

interface IdStepProps {
  onBack: () => void;
  /** False when the person chose to verify later. */
  onNext: (isVerified: boolean) => void;
}

interface Props {
  joinWaitlist: JoinWaitlist;
  finishOnboarding: FinishOnboarding;
  ask: AskPermission;
  /** Step 5, the ID check. It has its own provider, so it is passed in. */
  renderIdStep: (props: IdStepProps) => ReactNode;
  /** Opens Home. */
  onStart: () => void;
}

const steps = ["area", "work", "id", "contact", "promise", "permissions", "all set"] as const;

export function Onboarding(props: Props) {
  const [at, setAt] = useState(0);
  const [area, setArea] = useState<HomeArea | null>(null);
  const [goals, setGoals] = useState<Goals>({ findsWork: false, postsQuests: false, jobTypes: [] });
  const [isIdVerified, setIsIdVerified] = useState(false);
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
    case "id":
      return props.renderIdStep({
        ...move,
        onNext: (isVerified) => {
          setIsIdVerified(isVerified);
          move.onNext();
        },
      });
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
          area={area}
          goals={goals}
          isIdVerified={isIdVerified}
          contactName={emergencyContact?.name ?? null}
          onStart={props.onStart}
        />
      );
  }
}
