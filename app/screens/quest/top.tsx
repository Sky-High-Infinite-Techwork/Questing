// The top of a quest: what kind it is, its title, what it pays, and when, where and how long.
import { StyleSheet, useWindowDimensions, View } from "react-native";

import { Text } from "../../theme/text";
import { useTheme } from "../../theme/theme";
import { showMiles } from "../../ui/distance";
import { dayWords, dollars, lengthWords, whenWords } from "../../ui/job-words";
import { Chip } from "./chip";
import { Icon, type IconName } from "./icons";
import type { Quest } from "./places";

interface Props {
  quest: Quest;
  now: Date;
  /** Null when the phone doesn't know, or may not say, where it is. */
  milesAway: number | null;
  /** Set while people can still apply for it or claim it. */
  isOpen: boolean;
}

const repeatWords = {
  weekly: "Every week",
  every_two_weeks: "Every 2 weeks",
  monthly: "Every month",
} as const;

export function Top({ quest, now, milesAway, isOpen }: Props) {
  const { textScale } = useTheme();
  const { startsAt, endsAt, repeats, town } = quest;
  const size = 33 * textScale;
  const isRoomy = useIsRoomy();
  return (
    <View style={styles.top}>
      <View style={styles.chips}>
        {quest.kind === "help" ? (
          <Chip color="care" back="careSoft" icon="heart">
            Help request
          </Chip>
        ) : (
          <Chip color="accentText" back="accentSoft">
            Paid job
          </Chip>
        )}
        {isOpen && quest.hiring.mode === "apply" && (
          <Chip color="accentText" back="accentSoft">
            Apply
          </Chip>
        )}
        {isOpen && quest.hiring.mode === "first_come" && (
          <Chip color="good" back="goodSoft">
            First come
          </Chip>
        )}
        {isOpen && dayWords(startsAt, now) === "Today" && (
          <Chip color="muted" back="surface">
            Same-day
          </Chip>
        )}
        {repeats && (
          <Chip color="muted" back="surface">
            {repeatWords[repeats]}
          </Chip>
        )}
      </View>
      <Text
        kind="screenTitle"
        accessibilityRole="header"
        style={{ fontSize: size, lineHeight: size * 1.08, letterSpacing: size * -0.025 }}
      >
        {quest.title}
      </Text>
      <Pay pay={quest.pay} />
      <View style={isRoomy ? styles.factRows : styles.facts}>
        <Fact icon="clock" label="When" wide={1.15}>
          {whenWords(startsAt, endsAt, now)}
        </Fact>
        <Fact
          icon="pin"
          label={milesAway === null ? "Where" : `${showMiles(milesAway)} mi away`}
          wide={0.9}
          isLined
        >
          {town}
        </Fact>
        <Fact icon="timer" label="Takes" wide={0.95} isLined>
          {lengthWords(startsAt, endsAt)}
        </Fact>
      </View>
    </View>
  );
}

function Pay({ pay }: Pick<Quest, "pay">) {
  const { textScale } = useTheme();
  const size = 42 * textScale;
  return (
    <View accessible style={styles.pay}>
      <Text
        kind="screenTitle"
        color={pay ? "ink" : "care"}
        style={{ fontSize: size, lineHeight: size * 1.05, letterSpacing: size * -0.03 }}
      >
        {pay ? dollars(pay.cents) : "Free"}
      </Text>
      <Text kind="button" weight="semibold" color="muted" style={styles.shrink}>
        {pay ? `per ${pay.unit}` : "help request · lend a hand"}
      </Text>
    </View>
  );
}

/** Large text needs the whole width for each fact. */
function useIsRoomy(): boolean {
  const { textScale } = useTheme();
  return useWindowDimensions().fontScale * textScale > 1.2;
}

interface FactProps {
  icon: IconName;
  label: string;
  /** Its share of the row. */
  wide: number;
  isLined?: boolean;
  children: string;
}

function Fact({ icon, label, wide, isLined = false, children }: FactProps) {
  const { colors } = useTheme();
  const isRoomy = useIsRoomy();
  return (
    <View
      accessible
      accessibilityLabel={`${label}: ${children}`}
      style={
        isRoomy
          ? styles.factRow
          : [
              styles.fact,
              { flex: wide },
              isLined && { borderLeftWidth: 1, borderLeftColor: colors.line },
            ]
      }
    >
      <Icon name={icon} color={colors.accentText} size={20} />
      <View style={[styles.factWords, isRoomy && styles.shrink]}>
        <Text weight="bold">{children}</Text>
        <Text kind="small" weight="medium" color="muted">
          {label}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  top: { gap: 12 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  pay: { flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", columnGap: 8 },
  facts: { flexDirection: "row", marginTop: 8, marginHorizontal: -12 },
  factWords: { gap: 3 },
  fact: { paddingHorizontal: 12, gap: 7 },
  factRows: { marginTop: 8, gap: 12 },
  factRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  shrink: { flexShrink: 1 },
});
