// Home, the screen a signed-in person lands on: who they are, and the one thing to do next. What
// other sections show around that comes in as its places.
import { type NavigationProp, useIsFocused, useNavigation } from "@react-navigation/native";
import { useEffect } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import type { Read } from "../../data/open-reads";
import { useRead, useReads } from "../../data/use-read";
import { SkyScreen } from "../../look/sky-screen";
import { SkyText } from "../../look/sky-text";
import { useNow } from "../../look/use-view";
import type { Account } from "../../session/phone-store";
import type { Routes } from "../../shell/routes";
import { Logo } from "../../theme/logo";
import { useTheme } from "../../theme/theme";
import { StatusLine } from "../../ui/status-line";
import { Icon } from "./icons";
import { NextStep, NextStepLoading, NextStepProblem } from "./next-step";
import type { Places } from "./places";

interface Props {
  /** What came with the sign-in, for the moment before this phone has the saved answer, or if it has none. */
  kept: Account | null;
  /** Gets each new answer, for opening the app with no signal. */
  onLoaded: (account: Account) => void;
  /** Room at the end, so the last card scrolls clear of the tab bar. */
  endSpace: number;
  places: Places;
}

export function Home({ kept, onLoaded, endSpace, places }: Props) {
  const { colors } = useTheme();
  const isPaused = !useIsFocused();
  const navigation = useNavigation<NavigationProp<Routes>>();
  const reads = useReads();
  const read = useRead("loadMyAccount", {});
  const { isPulled } = read;
  const account = read.status === "ready" ? read.data : kept;
  const isLoading = isPulled || read.status === "opening" || read.status === "loading";

  const fresh = read.status === "ready" && read.update === null ? read.data : null;
  useEffect(() => {
    if (fresh) onLoaded(fresh);
  }, [fresh, onLoaded]);

  const onPull = () => {
    read.onPull();
    // Each says for itself how it went.
    for (const name of readsOf(places)) void reads.refresh([name]).catch(() => null);
  };
  const onFindWork = () => {
    navigation.navigate("Tabs", { screen: "Map" });
  };
  const onPostQuest = () => {
    navigation.navigate("PostQuest");
  };
  const onVerifyId = () => {
    navigation.navigate("VerifyId");
  };

  return (
    <SkyScreen
      // The live weather feed is not built yet, so the sky follows the season and the hour.
      weather="clear"
      title={
        <View style={styles.brand}>
          <View
            style={[
              styles.logo,
              { backgroundColor: colors.accent, boxShadow: `0 0 0 1px ${colors.onAccent}47` },
            ]}
          >
            <Logo size={32} />
          </View>
          <SkyText kind="heading">Questing</SkyText>
        </View>
      }
      heading={
        <View style={styles.heading}>
          <Greeting account={account} isPaused={isPaused} />
          {account && <Badges isIdVerified={account.isIdVerified} onVerifyId={onVerifyId} />}
          <StatusLine
            status={isPulled ? "updating" : problemOf(read, account !== null)}
            {...(read.status === "ready" && read.savedAt && { savedAt: read.savedAt })}
            isOnSky
          />
        </View>
      }
      endSpace={endSpace}
      isPaused={isPaused}
      refresh={{ isRunning: isPulled, onPull }}
    >
      {show(places.above)}
      {account ? (
        <NextStep
          account={account}
          isSaved={read.status === "ready" && read.update === "noSignal" && !!read.savedAt}
          onFindWork={onFindWork}
          onPostQuest={onPostQuest}
        />
      ) : isLoading ? (
        <NextStepLoading />
      ) : (
        <NextStepProblem />
      )}
      {show(places.below)}
    </SkyScreen>
  );
}

const readsOf = ({ above, below }: Places) =>
  [...Object.values(above), ...Object.values(below)].flatMap((place) => place?.reads ?? []);

const show = (places: Places["above" | "below"]) =>
  Object.entries(places).map(([name, place]) => place && <place.Show key={name} />);

/** What the line in the sky says. A quiet update doesn't show. */
function problemOf(read: Read<Account>, hasAccount: boolean) {
  if (read.status === "ready") return read.update === "updating" ? null : read.update;
  if (read.status === "failed" && read.why === "noSignal") return "noSignal";
  // Without an account the next-step card already explains a failed load.
  return (read.status === "failed" || read.status === "gone") && hasAccount ? "failed" : null;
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
  const white = useTheme().colors.onAccent;
  return (
    <View style={styles.badges}>
      <SkyText weight="semibold">New on Questing</SkyText>
      {isIdVerified ? (
        <View style={styles.badge}>
          <Icon name="shieldCheck" color={white} size={16} />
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
          <Icon name="shield" color={white} size={16} />
          <SkyText weight="semibold" style={styles.underline}>
            Verify your ID
          </SkyText>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  brand: { flexDirection: "row", alignItems: "center", gap: 9, height: 44 },
  logo: { width: 32, height: 32, borderRadius: 10, overflow: "hidden" },
  heading: { gap: 6 },
  badges: { flexDirection: "row", flexWrap: "wrap", columnGap: 16, rowGap: 6, marginTop: 8 },
  badge: { flexDirection: "row", alignItems: "center", gap: 5 },
  // Tall enough to tap, without pushing the lines around it apart.
  badgeButton: { paddingVertical: 12, marginVertical: -12 },
  underline: { textDecorationLine: "underline" },
});
