// The root of the phone app.
import Constants from "expo-constants";
import { type ReactNode, useEffect, useState } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { BuildInfoProvider } from "./build-info/build-info";
import { countUnsent } from "./outbox/things";
import { deletePickedPhoto } from "./screens/accounts/onboarding/picked-photo";
import { SignedIn } from "./session/joined/signed-in";
import { createSignIn } from "./session/sign-in";
import { SignInContext } from "./session/use-sign-in";
import { FrontDoor } from "./shell/front-door";
import { Shell } from "./shell/shell";
import { createPeopleStore, type PeopleStore } from "./store/people-store";
import { ThemeProvider } from "./theme/theme";

/** From QUESTING_SERVER_URL, through app.config.ts. Without one, it is the server on this computer. */
const address: unknown = Constants.expoConfig?.extra?.serverUrl;
const serverUrl = typeof address === "string" ? address : "http://localhost:3000";

interface Props {
  /** The phone run passes its own, because only one may use the phone's list of keys at a time. */
  phonePeople?: PeopleStore;
  /** What someone who is all the way in sees. */
  home?: ReactNode;
}

export default function App({ phonePeople, home = <Shell /> }: Props) {
  const [people] = useState(() => phonePeople ?? createPeopleStore(countUnsent));
  const [signIn] = useState(() =>
    createSignIn({ serverUrl, onKnown: (accountId) => void people.tidy(accountId) }),
  );
  // The app may have stopped last time while the contact picker was open.
  useEffect(deletePickedPhoto, []);
  return (
    <ThemeProvider>
      <BuildInfoProvider>
        <SafeAreaProvider>
          <SignInContext value={signIn}>
            <FrontDoor
              home={
                <SignedIn people={people} serverUrl={serverUrl}>
                  {home}
                </SignedIn>
              }
            />
          </SignInContext>
        </SafeAreaProvider>
      </BuildInfoProvider>
    </ThemeProvider>
  );
}
