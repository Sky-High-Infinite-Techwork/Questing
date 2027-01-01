// Keeps the age notice above the signed-in screens so it survives their removal.
import { createContext, type ReactNode, use, useState } from "react";
import { ActivityIndicator } from "react-native";

import { useAction } from "../../../outbox/use-action";
import type { Session } from "../../../session/phone-store";
import { useSignIn } from "../../../session/use-sign-in";
import { Message, Problem } from "../../../store/screens/message";
import { Text } from "../../../theme/text";
import { Button } from "../../../ui/button";

const Closed = createContext<((session: Session) => void) | null>(null);

/** Both actions can report that the server has already closed this account. */
export function useIdCheck<Name extends "startIdCheck" | "finishIdCheck">(name: Name) {
  const closed = use(Closed);
  const { place } = useSignIn();
  const { run, isSending } = useAction(name);
  if (!closed) throw new Error("ID checks need an IdAgeLimit.");

  return {
    isSending,
    run: async (input: Parameters<typeof run>[0]) => {
      const answer = await run(input);
      if (!answer.ok && answer.code === "under_18" && place.at === "home") closed(place.session);
      return answer;
    },
  };
}

interface Props {
  children: ReactNode;
  onSupport: () => void;
}

/** Mount inside the sign-in context, outside FrontDoor. No account data goes in the notice. */
export function IdAgeLimit({ children, onSupport }: Props) {
  const { getPlace, place, signOut, tryAgain } = useSignIn();
  const [closing, setClosing] = useState(false);
  const [retry, setRetry] = useState<Session | null>(null);

  function close(session: Session) {
    const current = getPlace();
    if (current.at !== "home" || current.session !== session) return;
    // Hide Home even if the first durable sign-out write fails. Never send pending work
    // for a closed account. signOut records the interrupted wipe for an offline restart.
    setClosing(true);
    setRetry(null);
    void signOut().then((started) => {
      if (!started) setRetry(session);
    });
  }

  if (!closing) return <Closed value={close}>{children}</Closed>;

  function leave() {
    setClosing(false);
  }

  return (
    <Message words="Questing is for adults, 18 and older." isSignedIn={false}>
      {place.at === "welcome" ? (
        <>
          <Text kind="intro" color="muted">
            We closed this account and signed you out. We delete the information in this account.
            You can sign up again when you are 18.
          </Text>
          <Button label="Back to welcome" onPress={leave} />
          <Button
            label="Contact support"
            kind="second"
            onPress={() => {
              leave();
              onSupport();
            }}
          />
        </>
      ) : retry || place.at === "stuck" ? (
        <>
          <Problem words="We couldn’t close the last sign-in" />
          <Button
            label="Try again"
            onPress={() => {
              if (retry) close(retry);
              else void tryAgain();
            }}
          />
        </>
      ) : (
        <ActivityIndicator accessibilityLabel="Loading" />
      )}
    </Message>
  );
}
