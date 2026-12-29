// The places on Quests that other sections fill. An empty one shows nothing. The section that builds
// one adds the props it needs, in a small pull request of its own.
import { Pressable, StyleSheet, View } from "react-native";

import { Text } from "../../theme/text";
import { useTheme } from "../../theme/theme";

/** Hiring puts booked jobs and sent offers here. Map and search adds Saved. */
export function WorkingSide({ onFindWork }: { onFindWork: () => void }) {
  const { card, colors } = useTheme();
  return (
    <View style={[card, styles.empty]}>
      <Text kind="small" color="muted" style={styles.centered}>
        Nothing booked yet. Accept a quest and it shows up here.
      </Text>
      <Pressable
        accessibilityRole="button"
        onPress={onFindWork}
        style={({ pressed }) => [
          styles.button,
          {
            backgroundColor: colors.surface,
            borderColor: colors.line,
            opacity: pressed ? 0.85 : 1,
          },
        ]}
      >
        <Text weight="heavy">Find work on the map</Text>
      </Pressable>
    </View>
  );
}

/** Hiring: how many offers wait for an answer, beside the word Posted. */
export const WaitingOffers = () => null;

/** Regulars (G2): the person's regular jobs, above Done. */
export const RegularJobs = () => null;

/** Live work (L5): Cancel, at the end of the status line of an active post. */
export const CancelPost = () => null;

/** Regulars (G1): Book again, at the end of a finished post. */
export const BookAgain = () => null;

const styles = StyleSheet.create({
  empty: { paddingVertical: 20, paddingHorizontal: 18, gap: 10, alignItems: "center" },
  centered: { textAlign: "center" },
  button: {
    minHeight: 48,
    justifyContent: "center",
    paddingVertical: 8,
    paddingHorizontal: 16,
    borderRadius: 14,
    borderWidth: 1,
  },
});
