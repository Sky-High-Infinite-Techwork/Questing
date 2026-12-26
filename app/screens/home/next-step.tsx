// The one thing to do next, at the top of Home, and what stands in its place while it loads or when
// it cannot.
import { type ReactNode, useEffect } from "react";
import {
  Animated,
  Pressable,
  StyleSheet,
  useAnimatedValue,
  useWindowDimensions,
  View,
} from "react-native";

import { useReduceMotion } from "../../theme/motion";
import { Text } from "../../theme/text";
import { useTheme } from "../../theme/theme";
import { Icon, type IconName } from "./icons";
import type { Account } from "./use-account";

interface Props {
  account: Account;
  /** True when what shows is what this phone saved last time. */
  isSaved: boolean;
  onFindWork: () => void;
  onPostQuest: () => void;
}

export function NextStep({ account, isSaved, onFindWork, onPostQuest }: Props) {
  const { colors } = useTheme();
  const saved = isSaved && (
    <Text kind="caption" color="muted" style={styles.saved}>
      Saved on this phone. We’ll update this when you’re back online.
    </Text>
  );

  if (!account.findsWork) {
    return (
      <Row icon="check" iconColor={colors.good} tile={colors.goodSoft}>
        <Text kind="caption" weight="bold" color="accentText">
          Next step
        </Text>
        <Text kind="heading">You’re set for now.</Text>
        <View style={styles.links}>
          <Link label="Find work" onPress={onFindWork} />
          <Text kind="small" color="muted">
            {" or "}
          </Text>
          <Link label="post a quest" onPress={onPostQuest} />
          <Text kind="small" color="muted">
            .
          </Text>
        </View>
        {saved}
      </Row>
    );
  }

  return (
    <Pressable
      accessibilityRole="button"
      onPress={onFindWork}
      style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1 })}
    >
      <Row
        icon="map"
        iconColor={colors.onAccent}
        tile={colors.accent}
        end={<Icon name="right" color={colors.muted} size={18} />}
      >
        <Text kind="caption" weight="bold" color="accentText">
          Next step
        </Text>
        <Text kind="heading">
          {account.isIdVerified
            ? "Find your first job."
            : "Look around. Verify your ID when you apply."}
        </Text>
        <Text kind="small" color="muted">
          Jobs near {account.town ?? "you"} are on the map.
        </Text>
        {saved}
      </Row>
    </Pressable>
  );
}

function Link({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={styles.link}>
      <Text kind="small" weight="bold" color="accentText">
        {label}
      </Text>
    </Pressable>
  );
}

export function NextStepProblem() {
  const { colors } = useTheme();
  return (
    <View accessible accessibilityRole="alert">
      <Row icon="warning" iconColor={colors.danger} tile={`${colors.danger}1A`}>
        <Text kind="label">We couldn’t load your next step.</Text>
        <Text kind="small" color="muted">
          Pull down to try again.
        </Text>
      </Row>
    </View>
  );
}

interface RowProps {
  icon: IconName;
  iconColor: string;
  tile: string;
  end?: ReactNode;
  children: ReactNode;
}

function Row({ icon, iconColor, tile, end, children }: RowProps) {
  const { card } = useTheme();
  return (
    <View style={[card, styles.row]}>
      <View style={[styles.tile, { backgroundColor: tile }]}>
        <Icon name={icon} color={iconColor} size={20} />
      </View>
      <View style={styles.words}>{children}</View>
      {end}
    </View>
  );
}

const SWEEP = 1400;

/** Holds the card's place while it loads. A light sweeps over it, unless Reduce Motion is on. */
export function NextStepLoading() {
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const reduceMotion = useReduceMotion();
  const sweep = useAnimatedValue(0);

  useEffect(() => {
    if (reduceMotion) return;
    const loop = Animated.loop(
      Animated.timing(sweep, {
        toValue: 1,
        duration: SWEEP,
        easing: (t) => t,
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => {
      loop.stop();
      sweep.setValue(0);
    };
  }, [reduceMotion, sweep]);

  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel="Loading your next step"
      style={[styles.loading, { backgroundColor: colors.track }]}
    >
      <Animated.View
        style={[
          StyleSheet.absoluteFill,
          {
            backgroundImage: `linear-gradient(90deg, ${colors.surface}00, ${colors.surface}8C, ${colors.surface}00)`,
            transform: [
              {
                translateX: sweep.interpolate({ inputRange: [0, 1], outputRange: [-width, width] }),
              },
            ],
          },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    minHeight: 78,
    paddingVertical: 14,
    paddingHorizontal: 16,
  },
  tile: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  words: { flex: 1, gap: 2 },
  saved: { marginTop: 2 },
  links: { flexDirection: "row", flexWrap: "wrap", alignItems: "center" },
  // Tall enough to tap, without pushing the lines around it apart.
  link: { paddingVertical: 13, marginVertical: -13 },
  loading: { height: 78, borderRadius: 24, overflow: "hidden" },
});
