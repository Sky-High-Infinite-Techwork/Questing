// Goes around the signed-in screens. It gives them everything the phone keeps for this person, all at
// once, and shows them only while it is open.
import { type ReactNode, useEffect, useState, useSyncExternalStore } from "react";
import { View } from "react-native";

import { ReadsContext } from "../../data/use-read";
import { FilesContext } from "../../files/use-file";
import { SendContext } from "../../outbox/use-action";
import { OutboxProvider } from "../../outbox/use-outbox";
import type { PeopleStore } from "../../store/people-store";
import { CannotOpen, OlderApp, UpdateNeeded } from "../../store/screens/cannot-go-on";
import { StoreContext } from "../../store/use-kept";
import { useTheme } from "../../theme/theme";
import { ToastProvider } from "../../ui/toast";
import type { Session } from "../phone-store";
import { useSignIn } from "../use-sign-in";
import { createJoin } from "./join";
import { NeverSent } from "./never-sent";
import { takeOver } from "./while-away";

interface Props {
  people: PeopleStore;
  serverUrl: string;
  children: ReactNode;
}

export function SignedIn(props: Props) {
  const { place } = useSignIn();
  if (place.at !== "home") return null;
  // Another sign-in starts from nothing, so no part of the last one can still be on screen.
  return <OneSignIn key={place.session.sessionToken} session={place.session} {...props} />;
}

function OneSignIn({ session, people, serverUrl, children }: Props & { session: Session }) {
  const { getPlace, end } = useSignIn();
  const { colors } = useTheme();
  const [join] = useState(() =>
    createJoin({
      people,
      session,
      serverUrl,
      isCurrent: () => {
        const place = getPlace();
        return place.at === "home" && place.session === session;
      },
      onSignInEnded: () => {
        end(session);
      },
    }),
  );
  const joined = useSyncExternalStore(join.watch, join.look);

  useEffect(() => {
    const giveBack = takeOver(join);
    void join.open();
    return () => {
      giveBack(); // By now the screens are gone.
      join.close();
    };
  }, [join]);

  switch (joined.at) {
    case "opening":
      return <View style={{ flex: 1, backgroundColor: colors.background }} />;
    case "update needed":
      return <UpdateNeeded isSignedIn />;
    case "older app":
      return <OlderApp isSignedIn />;
    case "cannot open":
      return (
        <CannotOpen
          key={joined.times}
          isSignedIn
          onRetry={() => void join.open()}
          onStartFresh={() => void join.startFresh()}
        />
      );
    case "open": {
      const { store, reads, outbox, files, send, neverSent } = joined.things;
      return (
        <StoreContext value={store}>
          <ReadsContext value={reads}>
            <OutboxProvider outbox={outbox}>
              <FilesContext value={files}>
                <SendContext value={send}>
                  <ToastProvider>
                    {children}
                    {neverSent > 0 && (
                      <NeverSent count={neverSent} onRead={() => void join.toldNeverSent()} />
                    )}
                  </ToastProvider>
                </SendContext>
              </FilesContext>
            </OutboxProvider>
          </ReadsContext>
        </StoreContext>
      );
    }
  }
}
