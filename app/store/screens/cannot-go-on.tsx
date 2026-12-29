// The three full-screen messages: the app is too old for the server, too old for what is saved, or
// can't open what is saved.
import Constants from "expo-constants";
import { useState } from "react";

import { Button } from "../../ui/button";
import { Message, Problem, useLink } from "./message";

interface Props {
  isSignedIn: boolean;
}

/** Where the newest app is, from the app config. Missing until there is a store or a test page. */
const updateUrl: unknown = Constants.expoConfig?.extra?.updateUrl;

export function UpdateNeeded({ isSignedIn }: Props) {
  return (
    <Message
      isSignedIn={isSignedIn}
      words="Update Questing to keep going. Anything waiting to send is safe on this phone."
    >
      {typeof updateUrl === "string" && <UpdateButton url={updateUrl} />}
    </Message>
  );
}

function UpdateButton({ url }: { url: string }) {
  const { open, hasFailed } = useLink(url);
  return (
    <>
      <Button label="Update" onPress={open} />
      {hasFailed && <Problem words="That didn’t open. Try again." />}
    </>
  );
}

export function OlderApp({ isSignedIn }: Props) {
  return (
    <Message
      isSignedIn={isSignedIn}
      words="This is an older version of Questing. Install the newest one to open what’s saved on this phone."
    />
  );
}

interface CannotOpenProps extends Props {
  onRetry: () => void;
  /** Deletes everything this person saved here. They were asked twice. */
  onStartFresh: () => void;
}

export function CannotOpen({ isSignedIn, onRetry, onStartFresh }: CannotOpenProps) {
  const [isAsking, setIsAsking] = useState(false);
  if (isAsking) {
    return (
      <Message isSignedIn={isSignedIn} words="Anything that hasn’t sent will be deleted.">
        <Button
          label="Go back"

          onPress={() => {
            setIsAsking(false);
          }}
        />
        <Button label="Start fresh" kind="second" onPress={onStartFresh} />
      </Message>
    );
  }
  return (
    <Message isSignedIn={isSignedIn} words="Questing can’t open what’s saved on this phone.">
      <Button label="Try again" onPress={onRetry} />
      <Button
        label="Start fresh"
        kind="second"
        onPress={() => {
          setIsAsking(true);
        }}
      />
    </Message>
  );
}
