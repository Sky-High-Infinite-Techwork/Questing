// The one thing to do next, at the top of Home, and what stands in its place while it loads or when
// it cannot.
import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import type { Account } from "../../session/phone-store";
import { Text } from "../../theme/text";
import { useTheme } from "../../theme/theme";
import { Bone, Skeleton } from "../../ui/skeleton";
import { Icon, type IconName } from "./icons";

interface Props {
  account: Account;
  /** True with no signal, when what shows is really saved on this phone. */
  isSaved: boolean;
  onFindWork: () => void;
  onPostQuest: () => void;
}

export function NextStep({ account, isSaved, onFindWork, onPostQuest }: Props) {
  const { colors } = useTheme();
  const saved = isSaved && (
    <Text kind="small" color="muted" style={styles.saved}>
      Saved on this phone. We’ll update this when you’re back online.
    </Text>
  );

  if (!account.findsWork) {
    return (
      <Row icon="check" iconColor={colors.good} tile={colors.goodSoft}>
        <Text kind="small" weight="bold" color="accentText">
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
        <Text kind="small" weight="bold" color="accentText">
          Next step
        </Text>
        <Text kind="heading">Find your first job.</Text>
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

export function NextStepLoading() {
  const { card } = useTheme();
  return (
    <Skeleton label="Loading your next step">
      <View style={card}>
        <Bone height={78} radius={24} />
      </View>
    </Skeleton>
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
});
