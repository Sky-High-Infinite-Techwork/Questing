// Home, the screen a signed-in person lands on: who they are, and the one thing to do next.
// Later sections add their own cards here. Until then Home leaves each one out.
import { useEffect } from "react";
import { AccessibilityInfo, Platform, Pressable, StyleSheet, View } from "react-native";

import { SkyScreen } from "../../look/sky-screen";
import { SkyText } from "../../look/sky-text";
import { useNow } from "../../look/use-view";
import { Logo } from "../../theme/logo";
import { Text } from "../../theme/text";
import { useTheme } from "../../theme/theme";
import { Icon, type IconName } from "./icons";
import { NextStep, NextStepLoading, NextStepProblem } from "./next-step";
import { type Account, type LoadAccount, useAccount } from "./use-account";

interface Props {
  /** What this phone saved last time, or null when it has nothing yet. */
  account: Account | null;
  load: LoadAccount;
  /** Gets each new answer, to save it and pass it back in as the account. */
  onLoaded: (account: Account) => void;
  onFindWork: () => void;
  onPostQuest: () => void;
  onVerifyId: () => void;
  /** Room at the end, so the last card scrolls clear of the tab bar. */
  endSpace: number;
  /** Set while Home is out of sight. */
  isPaused: boolean;
}

export function Home({ account, load, onLoaded, onFindWork, onPostQuest, ...props }: Props) {
  const { colors } = useTheme();
  const { last, isPulled, onPull } = useAccount({ load, onLoaded, isPaused: props.isPaused });

  return (
    <SkyScreen
      // The live weather feed is not built yet, so the sky follows the season and the hour.
      weather="clear"
      title={
        <View style={styles.brand}>
          <View style={[styles.logo, { backgroundColor: colors.accent }]}>
            <Logo size={32} />
          </View>
          <SkyText kind="heading">Questing</SkyText>
        </View>
      }
      heading={
        <View style={styles.heading}>
          <Greeting account={account} isPaused={props.isPaused} />
          {account && <Badges isIdVerified={account.isIdVerified} onVerifyId={props.onVerifyId} />}
          <StatusLine status={isPulled ? "updating" : last} hasAccount={account !== null} />
        </View>
      }
      endSpace={props.endSpace}
      isPaused={props.isPaused}
      refresh={{ isRunning: isPulled, onPull }}
    >
      {account ? (
        <NextStep
          account={account}
          isSaved={last === "no signal"}
          onFindWork={onFindWork}
          onPostQuest={onPostQuest}
        />
      ) : last === null || isPulled ? (
        <NextStepLoading />
      ) : (
        <NextStepProblem />
      )}
      <PostQuest onPress={onPostQuest} />
    </SkyScreen>
  );
}

function hello(hour: number): string {
  if (hour >= 4 && hour < 12) return "Good morning";
  if (hour >= 12 && hour < 17) return "Good afternoon";
  return "Good evening";
}

function Greeting({ account, isPaused }: { account: Account | null; isPaused: boolean }) {
  const { textScale } = useTheme();
  const now = useNow(isPaused);
  const words = hello(now.getHours());
  const day = now.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
  // The longest greeting is a little smaller, so it fits on one line with most names.
  const size = (words === "Good afternoon" ? 30.5 : 33) * textScale;
  return (
    <>
      <SkyText
        kind="screenTitle"
        accessibilityRole="header"
        style={{ fontSize: size, lineHeight: size * 1.1, letterSpacing: size * -0.025 }}
      >
        {account ? `${words}, ${account.firstName}` : words}
      </SkyText>
      <SkyText kind="label" weight="medium">
        {account?.town ? `${day} in ${account.town}` : day}
      </SkyText>
    </>
  );
}

interface BadgesProps {
  isIdVerified: boolean;
  onVerifyId: () => void;
}

function Badges({ isIdVerified, onVerifyId }: BadgesProps) {
  return (
    <View style={styles.badges}>
      <SkyText weight="semibold">New on Questing</SkyText>
      {isIdVerified ? (
        <View style={styles.badge}>
          <Icon name="shieldCheck" color="#FFFFFF" size={16} />
          <SkyText weight="semibold">ID verified</SkyText>
        </View>
      ) : (
        <Pressable
          accessibilityRole="button"
          // Without a name, a phone may read the words once for each layer of their shadow.
          accessibilityLabel="Verify your ID"
          onPress={onVerifyId}
          style={[styles.badge, styles.badgeButton]}
        >
          <Icon name="shield" color="#FFFFFF" size={16} />
          <SkyText weight="semibold" style={styles.underline}>
            Verify your ID
          </SkyText>
        </Pressable>
      )}
    </View>
  );
}

const statusLines: Record<"updating" | "no signal" | "failed", { icon: IconName; words: string }> =
  {
    updating: { icon: "updating", words: "Updating." },
    "no signal": {
      icon: "noSignal",
      words: "No signal. We’ll try again when you’re back online.",
    },
    failed: { icon: "warning", words: "Couldn’t update. Pull down to try again." },
  };

interface StatusProps {
  status: keyof typeof statusLines | "loaded" | null;
  hasAccount: boolean;
}

/** Says how the last update went, out loud too for a person using a screen reader. */
function StatusLine({ status, hasAccount }: StatusProps) {
  // With nothing to update yet, the card below already says that loading failed.
  const isQuiet = status === null || status === "loaded" || (status === "failed" && !hasAccount);
  const line = isQuiet ? null : statusLines[status];
  const words = line?.words;
  useEffect(() => {
    // Android reads a live region by itself.
    if (Platform.OS === "ios" && words) AccessibilityInfo.announceForAccessibility(words);
  }, [words]);

  if (!line) return null;
  return (
    <View accessible accessibilityLiveRegion="polite" style={styles.status}>
      <Icon name={line.icon} color="#FFFFFF" size={16} />
      <Text kind="small" weight="semibold" style={styles.statusWords}>
        {line.words}
      </Text>
    </View>
  );
}

function PostQuest({ onPress }: { onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.post,
        { backgroundColor: colors.accent, opacity: pressed ? 0.85 : 1 },
      ]}
    >
      <View style={styles.plus}>
        <Icon name="plus" color={colors.onAccent} size={24} />
      </View>
      <View style={styles.postWords}>
        <Text kind="heading" color="onAccent">
          Post a quest
        </Text>
        <Text weight="semibold" color="onAccent">
          Need a hand? Neighbors nearby can offer to help.
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  brand: { flexDirection: "row", alignItems: "center", gap: 9, height: 44 },
  logo: {
    width: 32,
    height: 32,
    borderRadius: 10,
    overflow: "hidden",
    boxShadow: "0 0 0 1px rgba(255, 255, 255, 0.28)",
  },
  heading: { gap: 6 },
  badges: { flexDirection: "row", flexWrap: "wrap", columnGap: 16, rowGap: 6, marginTop: 8 },
  badge: { flexDirection: "row", alignItems: "center", gap: 5 },
  // Tall enough to tap, without pushing the lines around it apart.
  badgeButton: { paddingVertical: 12, marginVertical: -12 },
  underline: { textDecorationLine: "underline" },
  status: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 4,
    paddingVertical: 9,
    paddingHorizontal: 13,
    borderRadius: 14,
    backgroundColor: "rgba(4, 12, 28, 0.5)",
  },
  statusWords: { flexShrink: 1, color: "#FFFFFF" },
  post: { flexDirection: "row", alignItems: "center", gap: 14, padding: 18, borderRadius: 26 },
  plus: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255, 255, 255, 0.18)",
    boxShadow: "inset 0 0 0 1px rgba(255, 255, 255, 0.2)",
  },
  postWords: { flex: 1, gap: 3 },
});
