// Opens the part of the app a person belongs in: the welcome, onboarding, or the app itself.
import { StatusBar } from "expo-status-bar";
import { type ReactNode, useEffect } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";

import { askForLocation, askForNotifications } from "../permissions/ask-phone";
import { Onboarding } from "../screens/accounts/onboarding/onboarding";
import { MainButton, SecondButton } from "../screens/accounts/signup/main-button";
import { SignUp } from "../screens/accounts/signup/sign-up";
import { useSignIn } from "../session/use-sign-in";
import { UpdateNeeded } from "../store/screens/cannot-go-on";
import { Text } from "../theme/text";
import { useTheme } from "../theme/theme";

const askPhone = { location: askForLocation, notifications: askForNotifications };

/** `home` is the app itself, for someone who is all the way in. */
export function FrontDoor({ home }: { home: ReactNode }) {
  const { colorMode } = useTheme();
  return (
    <>
      <StatusBar style={colorMode === "dark" ? "light" : "dark"} />
      <Opened home={home} />
    </>
  );
}

function Opened({ home }: { home: ReactNode }) {
  const { place, send, open, tryAgain, start, forget, onboarded, goHome } = useSignIn();

  useEffect(() => {
    void open();
  }, [open]);

  switch (place.at) {
    case "opening":
      return <Opening isLoading={place.isLoading} />;
    case "stuck":
      return <Stuck why={place.why} onRetry={() => void tryAgain()} onLogIn={forget} />;
    case "update needed":
      return <UpdateNeeded isSignedIn={place.isSignedIn} />;
    case "welcome":
      return (
        <SignUp
          hasEnded={place.hasEnded}
          actions={{
            requestSignUpCode: (input) => send("requestSignUpCode", input),
            signUp: (input) => send("signUp", input),
            requestLogInCode: (input) => send("requestLogInCode", input),
            logIn: (input) => send("logIn", input),
          }}
          onSignedIn={start}
        />
      );
    case "onboarding":
      return (
        <Onboarding
          joinWaitlist={(input) => send("joinWaitlist", input)}
          finishOnboarding={async (input) => {
            const answer = await send("finishOnboarding", input);
            if (answer.ok) onboarded();
            return answer;
          }}
          ask={askPhone}
          firstName={place.firstName}
          onStart={goHome}
        />
      );
    case "home":
      return home;
  }
}

/** Reading the phone's store takes a moment, so only a load from the server shows a spinner. */
function Opening({ isLoading }: { isLoading: boolean }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.middle, { backgroundColor: colors.background }]}>
      {isLoading && (
        <ActivityIndicator accessibilityLabel="Loading" color={colors.accent} size="large" />
      )}
    </View>
  );
}

const problems = {
  "store shut": {
    title: "We couldn’t open your sign-in",
    about: "Your phone didn’t let us read it. Try again, or log in with a new code.",
  },
  "no signal": {
    title: "No signal",
    about: "You’re still signed in. Connect, then try again.",
  },
  failed: {
    title: "We couldn’t load your account",
    about: "You’re still signed in. Try again in a moment.",
  },
  "not saved": {
    title: "We couldn’t save your sign-in",
    about: "Your phone didn’t let us keep it. Try again in a moment.",
  },
  "not closed": {
    title: "We couldn’t close the last sign-in",
    about: "Your phone didn’t let us. Try again before anyone logs in.",
  },
};

interface StuckProps {
  why: keyof typeof problems;
  onRetry: () => void;
  onLogIn: () => void;
}

function Stuck({ why, onRetry, onLogIn }: StuckProps) {
  const { colors } = useTheme();
  const { title, about } = problems[why];
  return (
    <View style={[styles.middle, { backgroundColor: colors.background }]}>
      <View accessible accessibilityRole="alert" style={styles.words}>
        <Text kind="screenTitle">{title}</Text>
        <Text kind="label" weight="regular" color="muted">
          {about}
        </Text>
      </View>
      <MainButton label="Try again" onPress={onRetry} />
      {why === "store shut" && <SecondButton label="Log in again" onPress={onLogIn} />}
    </View>
  );
}

const styles = StyleSheet.create({
  middle: { flex: 1, justifyContent: "center", paddingHorizontal: 24, gap: 14 },
  words: { gap: 6, paddingBottom: 6 },
});
