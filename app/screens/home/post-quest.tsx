// The wide card that starts a post. It stands in for your posts until posting builds them.
import { type NavigationProp, useNavigation } from "@react-navigation/native";
import { Pressable, StyleSheet, View } from "react-native";

import type { Routes } from "../../shell/routes";
import { Text } from "../../theme/text";
import { useTheme } from "../../theme/theme";
import { Icon } from "./icons";

export function PostQuest() {
  const { colors } = useTheme();
  const navigation = useNavigation<NavigationProp<Routes>>();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => {
        navigation.navigate("PostQuest");
      }}
      style={({ pressed }) => [
        styles.post,
        { backgroundColor: colors.accent, opacity: pressed ? 0.85 : 1 },
      ]}
    >
      <View
        style={[
          styles.plus,
          {
            backgroundColor: `${colors.onAccent}2E`,
            boxShadow: `inset 0 0 0 1px ${colors.onAccent}33`,
          },
        ]}
      >
        <Icon name="plus" color={colors.onAccent} size={24} />
      </View>
      <View style={styles.words}>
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
  post: { flexDirection: "row", alignItems: "center", gap: 14, padding: 18, borderRadius: 26 },
  plus: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: "center",
    justifyContent: "center",
  },
  words: { flex: 1, gap: 3 },
});
