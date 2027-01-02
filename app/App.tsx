// The root of the phone app.
import { type ReactNode, useEffect, useState } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { BuildInfoProvider } from "./build-info/build-info";
import { onGoodMoment } from "./outbox/good-moments";
import { countUnsent } from "./outbox/things";
import { serverUrl } from "./server-url";
import { createOldEnding } from "./session/end-old";
import { SignedIn } from "./session/joined/signed-in";
import { closeForWakeUp } from "./session/joined/while-away";
import { createSignIn } from "./session/sign-in";
import { SignInContext } from "./session/use-sign-in";
import { FrontDoor } from "./shell/front-door";
import { Shell } from "./shell/shell";
import { createPeopleStore, type PeopleStore } from "./store/people-store";
import { ThemeProvider } from "./theme/theme";

interface Props {
  /** From whoever else uses it too, because only one may use the phone's list of keys at a time. */
  phonePeople?: PeopleStore;
  /** What someone who is all the way in sees. */
  home?: ReactNode;
}

export default function App({ phonePeople, home = <Shell /> }: Props) {
  const [people] = useState(() => phonePeople ?? createPeopleStore(countUnsent));
  const [{ tryNow: endOld }] = useState(() => createOldEnding(serverUrl));
  const [signIn] = useState(() =>
    createSignIn({
      serverUrl,
      onKnown: (accountId) => void people.tidy(accountId),
      wipe: people.wipe,
      onSignedOut: endOld,
    }),
  );
  useEffect(
    () =>
      signIn.subscribe(() => {
        // Nobody is all the way in, so nothing may go on sending as them.
        if (!["opening", "home"].includes(signIn.getPlace().at)) closeForWakeUp();
      }),
    [signIn],
  );
  useEffect(() => {
    endOld();
    return onGoodMoment(endOld);
  }, [endOld]);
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
