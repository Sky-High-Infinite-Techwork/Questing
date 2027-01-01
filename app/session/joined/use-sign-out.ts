// The steps of signing out, for a screen that asked "Sign out?" first. It sends what waits, and
// deletes nothing that didn't go without asking.
import { useEffect, useRef, useState } from "react";

import { countLeft, type LeftBehind, sendBeforeSignOut } from "../../outbox/before-sign-out";
import { useOutbox } from "../../outbox/use-outbox";
import { useSignIn } from "../use-sign-in";

type Step =
  | { at: "idle" }
  /** Words: `sendingFirstWords(count)`. */
  | { at: "sending"; count: number }
  /** Ask: `leftBehindWords(step)`. Then `stay` or `deleteAndLeave`. */
  | ({ at: "asking" } & LeftBehind)
  | { at: "leaving" }
  /** The phone couldn't, and they are still signed in. `start` tries again. */
  | { at: "failed" };

interface SigningOut {
  readonly step: Step;
  /** They said yes to "Sign out?". */
  readonly start: () => void;
  /** They keep their sign-in. What was already sent stays sent. */
  readonly stay: () => void;
  /** They said yes to deleting what `asking` counted. With more than that by now, it asks again. */
  readonly deleteAndLeave: () => void;
}

const nothing: LeftBehind = { unsent: 0, unsure: 0 };

export function useSignOut(): SigningOut {
  const outbox = useOutbox();
  const { signOut } = useSignIn();
  const [step, setStep] = useState<Step>({ at: "idle" });
  /** The same as `step`, but at once, so two taps are one. */
  const now = useRef<Step>(step);

  function go(next: Step): Step {
    now.current = next;
    setStep(next);
    return next;
  }

  // A screen that went away must not sign anyone out later.
  useEffect(
    () => () => {
      now.current = { at: "idle" };
    },
    [],
  );

  async function start() {
    if (now.current.at !== "idle" && now.current.at !== "failed") return;
    const { unsent, unsure } = countLeft(outbox);
    if (unsent + unsure > 0) {
      const sending = go({ at: "sending", count: unsent + unsure });
      await sendBeforeSignOut(outbox);
      if (now.current !== sending) return; // They stayed.
    }
    await leave(nothing);
  }

  async function leave(agreed: LeftBehind) {
    const left = countLeft(outbox);
    if (left.unsent > agreed.unsent || left.unsure > agreed.unsure) {
      go({ at: "asking", ...left });
      return;
    }
    const leaving = go({ at: "leaving" });
    const isOut = await signOut();
    if (!isOut && now.current === leaving) go({ at: "failed" });
  }

  return {
    step,
    start: () => void start(),
    stay: () => {
      if (now.current.at !== "leaving") go({ at: "idle" });
    },
    deleteAndLeave: () => {
      if (now.current.at === "asking") void leave(now.current);
    },
  };
}
