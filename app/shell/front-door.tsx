// Opens the part of the app a person belongs in: the welcome, onboarding, or the app itself.
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";

import { askForLocation, askForNotifications } from "../permissions/ask-phone";
import { Onboarding } from "../screens/accounts/onboarding/onboarding";
import { MainButton, SecondButton } from "../screens/accounts/signup/main-button";
import { SignUp } from "../screens/accounts/signup/sign-up";
import { NEW_STEPS, StepFrame } from "../screens/accounts/signup/step-frame";
import { useSignIn } from "../session/use-sign-in";
import { Text } from "../theme/text";
import { useTheme } from "../theme/theme";
import { Shell } from "./shell";

const askPhone = { location: askForLocation, notifications: askForNotifications };

export function FrontDoor() {
  const { colorMode } = useTheme();
  return (
    <>
      <StatusBar style={colorMode === "dark" ? "light" : "dark"} />
      <Opened />
    </>
  );
}

function Opened() {
  const { place, send, open, start, forget, onboarded, goHome } = useSignIn();

  useEffect(() => {
    void open();
  }, [open]);

  switch (place.at) {
    case "opening":
      return <Opening isLoading={place.isLoading} />;
    case "stuck":
      return <Stuck why={place.why} onRetry={() => void open()} onLogIn={forget} />;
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
          renderIdStep={({ onBack, onNext }) => (
            <IdStepComingSoon
              onBack={onBack}
              onLater={() => {
                onNext(false);
              }}
            />
          )}
          onStart={goHome}
        />
      );
    case "home":
      return <Shell />;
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

/** Holds the ID check's place until its part builds it. Until then everyone verifies later. */
function IdStepComingSoon({ onBack, onLater }: { onBack: () => void; onLater: () => void }) {
  return (
    <StepFrame
      at={5}
      of={NEW_STEPS}
      title="Verify your ID"
      about="Everyone on Questing is a verified adult, 18 or older."
      notice={null}
      onBack={onBack}
      button={{ label: "Verify later", onPress: onLater }}
    >
      <Text>The ID check is coming soon. You’ll need it before your first apply or post.</Text>
    </StepFrame>
  );
}

const styles = StyleSheet.create({
  middle: { flex: 1, justifyContent: "center", paddingHorizontal: 24, gap: 14 },
  words: { gap: 6, paddingBottom: 6 },
});
