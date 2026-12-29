// The rows on step 2 of a post: a box to check, a switch, and one choice of several. The whole row
// takes the tap.
import { Animated, Pressable, StyleSheet, View } from "react-native";

import { useSpring } from "../../../theme/motion";
import { Text } from "../../../theme/text";
import { useTheme } from "../../../theme/theme";
import { Icon } from "../../../ui/icon";

/** How far the switch's knob goes. */
const KNOB_TRAVEL = 20;

interface CheckProps {
  label: string;
  isOn: boolean;
  isFirst?: boolean;
  isRecommended?: boolean;
  onPress: () => void;
}

export function CheckRow({ label, isOn, isFirst, isRecommended, onPress }: CheckProps) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityHint={isRecommended ? "Recommended" : undefined}
      accessibilityState={{ checked: isOn }}
      onPress={onPress}
      style={[styles.row, !isFirst && { borderTopWidth: 1, borderColor: colors.line }]}
    >
      <View
        style={[
          styles.box,
          { borderColor: isOn ? colors.accent : colors.muted },
          isOn && { backgroundColor: colors.accent },
        ]}
      >
        {isOn && <Icon name="check" color={colors.onAccent} size={13} />}
      </View>
      <View style={styles.checkWords}>
        <Text kind="label" weight="semibold" style={styles.checkLabel}>
          {label}
        </Text>
        {isRecommended && (
          <View style={[styles.pill, { backgroundColor: colors.goodSoft }]}>
            <Text kind="small" weight="bold" color="good">
              Recommended
            </Text>
          </View>
        )}
      </View>
    </Pressable>
  );
}

interface SwitchProps {
  label: string;
  about: string;
  isOn: boolean;
  isFirst?: boolean;
  /** It can't change right now. It isn't marked as off, because a tap still says why. */
  isLocked?: boolean;
  onPress: () => void;
}

export function SwitchRow({ label, about, isOn, isFirst, isLocked = false, onPress }: SwitchProps) {
  const { colors } = useTheme();
  const knob = useSpring(isOn ? KNOB_TRAVEL : 0);
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityHint={about}
      accessibilityState={{ checked: isOn }}
      onPress={onPress}
      style={[styles.row, !isFirst && { borderTopWidth: 1, borderColor: colors.line }]}
    >
      <RowWords label={label} about={about} />
      <View
        style={[
          styles.track,
          { backgroundColor: isOn ? colors.accent : colors.track },
          isLocked && styles.locked,
        ]}
      >
        <Animated.View
          style={[
            styles.knob,
            {
              backgroundColor: colors.onAccent,
              boxShadow: `0 1px 3px ${colors.ink}40`,
              transform: [{ translateX: knob }],
            },
          ]}
        />
      </View>
    </Pressable>
  );
}

interface ChoiceProps {
  label: string;
  about: string;
  isPicked: boolean;
  isFirst: boolean;
  onPress: () => void;
}

/** Goes inside a view with the radiogroup role. */
export function ChoiceRow({ label, about, isPicked, isFirst, onPress }: ChoiceProps) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityHint={about}
      accessibilityState={{ checked: isPicked }}
      onPress={onPress}
      style={[styles.row, !isFirst && { borderTopWidth: 1, borderColor: colors.line }]}
    >
      <View
        style={[
          styles.ring,
          isPicked
            ? { borderWidth: 7, borderColor: colors.accent }
            : { borderWidth: 1.5, borderColor: colors.muted },
        ]}
      />
      <RowWords label={label} about={about} />
    </Pressable>
  );
}

function RowWords({ label, about }: { label: string; about: string }) {
  return (
    <View style={styles.words}>
      <Text kind="label">{label}</Text>
      <Text kind="small" color="muted">
        {about}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: 48,
    paddingVertical: 11,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  box: {
    width: 22,
    height: 22,
    borderRadius: 7,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
  },
  // With large text, "Recommended" goes under the words.
  checkWords: {
    flex: 1,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    columnGap: 12,
    rowGap: 4,
  },
  checkLabel: { flexGrow: 1 },
  pill: { paddingVertical: 2, paddingHorizontal: 8, borderRadius: 999 },
  words: { flex: 1, gap: 2 },
  track: { width: 50, height: 30, borderRadius: 15, padding: 3 },
  knob: { width: 24, height: 24, borderRadius: 12 },
  locked: { opacity: 0.55 },
  ring: { width: 22, height: 22, borderRadius: 11 },
});
