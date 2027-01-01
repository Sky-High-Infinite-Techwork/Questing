// Preview the offline decision only. Counts are separate, like the shared outbox result.
import { useRef, useState } from "react";

import { Text } from "../../../theme/text";
import { useAnnounce } from "../../../ui/announce";
import { Button } from "../../../ui/button";
import { Sheet } from "../../../ui/sheet";
import { leftBehindWords } from "../../../ui/words";

export interface SignOutFixture {
  account: string;
  unsent: number;
  unsure: number;
  onDecision: (choice: "sign-out" | "discard") => void;
}

export function OfflineSignOut(props: SignOutFixture) {
  const { account, unsent, unsure, onDecision } = props;
  if (
    ![unsent, unsure].every((n) => Number.isSafeInteger(n) && n >= 0) ||
    typeof onDecision !== "function"
  )
    return null;

  // New counts or a different account require a fresh decision.
  return <Confirmation key={`${account}:${String(unsent)}:${String(unsure)}`} {...props} />;
}

function Confirmation({ unsent, unsure, onDecision }: SignOutFixture) {
  const [open, setOpen] = useState(false);
  const [warning, setWarning] = useState(false);
  // The sheet stays mounted during dismissal. Ignore extra taps immediately.
  const active = useRef(false);
  const pending = leftBehindWords({ unsent, unsure: 0 });
  const uncertain = leftBehindWords({ unsent: 0, unsure });
  const words = [pending, uncertain].filter(Boolean).join(" ");
  useAnnounce(open && warning ? words : undefined);

  function ask() {
    active.current = true;
    setWarning(false);
    setOpen(true);
  }
  function close() {
    active.current = false;
    setOpen(false);
  }
  function confirm() {
    if (!active.current) return;
    if (!warning && words) {
      setWarning(true);
      return;
    }
    close();
    onDecision(unsent ? "discard" : "sign-out");
  }

  return (
    <>
      <Button label="Sign out" kind="second" onPress={ask} />
      <Sheet isOpen={open} onClose={close} title="Sign out?">
        {warning ? (
          <>
            {pending && <Text accessibilityLiveRegion="polite">{pending}</Text>}
            {uncertain && (
              <Text accessibilityLiveRegion="polite" color="help">
                {uncertain}
              </Text>
            )}
            <Button label="Keep me signed in" onPress={close} />
            <Button
              label={
                unsent === 0
                  ? "Sign out"
                  : unsent === 1
                    ? "Sign out and delete it"
                    : "Sign out and delete them"
              }
              kind="danger"
              onPress={confirm}
            />
          </>
        ) : (
          <>
            <Text color="muted">
              Your quests, chats and pay stay safe. Sign back in with your phone number any time.
            </Text>
            <Button label="Sign out" onPress={confirm} />
            <Button label="Stay signed in" kind="second" onPress={close} />
          </>
        )}
      </Sheet>
    </>
  );
}
