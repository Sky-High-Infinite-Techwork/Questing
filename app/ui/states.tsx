// What a screen or a list shows in place of its content: nothing here yet, or it couldn't load.
import { StyleSheet, View } from "react-native";

import { Text } from "../theme/text";
import { useTheme } from "../theme/theme";
import { useAnnounce } from "./announce";
import { Button } from "./button";
import { Icon } from "./icon";

interface EmptyProps {
  title: string;
  /** What will show up here, or what to do next. */
  about?: string;
  action?: { label: string; onPress: () => void };
}

export function Empty({ title, about, action }: EmptyProps) {
  const { card } = useTheme();
  return (
    <View style={[card, styles.empty]}>
      <Text kind="heading" style={styles.centered}>
        {title}
      </Text>
      {about !== undefined && (
        <Text kind="small" color="muted" style={styles.centered}>
          {about}
        </Text>
      )}
      {action && (
        <View style={styles.action}>
          <Button kind="second" size="small" {...action} />
        </View>
      )}
    </View>
  );
}

interface LoadProblemProps {
  /** What didn't load, to follow "Couldn't load", such as "your quests". */
  what: string;
  /** Adds a Try again button, for places a person can't pull down, such as a sheet. */
  onRetry?: () => void;
}

/** Only for a first load. When older things are still on screen, use StatusLine. */
export function LoadProblem({ what, onRetry }: LoadProblemProps) {
  const { card, colors } = useTheme();
  const title = `Couldn’t load ${what}.`;
  const about = onRetry ? undefined : "Pull down to try again.";
  useAnnounce(about ? `${title} ${about}` : title);
  return (
    <View style={[card, styles.problem]}>
      <View accessible accessibilityRole="alert" style={styles.row}>
        <View style={[styles.tile, { backgroundColor: `${colors.danger}1A` }]}>
          <Icon name="warning" color={colors.danger} size={20} />
        </View>
        <View style={styles.words}>
          <Text kind="label" weight="heavy">
            {title}
          </Text>
          {about !== undefined && (
            <Text kind="small" color="muted">
              {about}
            </Text>
          )}
        </View>
      </View>
      {onRetry && <Button label="Try again" size="small" onPress={onRetry} />}
    </View>
  );
}

const styles = StyleSheet.create({
  empty: { paddingVertical: 24, paddingHorizontal: 20, gap: 6, alignItems: "center" },
  centered: { textAlign: "center" },
  action: { marginTop: 8 },
  problem: { justifyContent: "center", minHeight: 78, padding: 16, gap: 14 },
  row: { flexDirection: "row", alignItems: "center", gap: 14 },
  tile: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  words: { flex: 1, gap: 2 },
});
