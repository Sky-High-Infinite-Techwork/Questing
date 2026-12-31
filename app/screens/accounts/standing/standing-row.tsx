// The red row on Home and Profile while an account is paused or closed. It shows nothing otherwise.
import { StyleSheet, View } from "react-native";

import { useTheme } from "../../../theme/theme";
import { Row } from "./parts";
import { useStanding } from "./use-standing";

export function StandingRow({ onSeeWhy }: { onSeeWhy: () => void }) {
  const { card } = useTheme();
  const standing = useStanding();
  if (standing === "fine") return null;
  return (
    <View style={[card, styles.card]}>
      <Row
        icon="info"
        label={`Your account is ${standing}`}
        about="See why, and what you can do"
        isDanger
        onPress={onSeeWhy}
      />
    </View>
  );
}

const styles = StyleSheet.create({ card: { paddingHorizontal: 16 } });
