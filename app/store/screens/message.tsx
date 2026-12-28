// The full-screen message shown when the app can't go on. Help must always be one tap away here, so
// every one of them has Call 911.
import { type ReactNode, useState } from "react";
import { Linking, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { Text } from "../../theme/text";
import { useTheme } from "../../theme/theme";
import { useAnnounce } from "../../ui/announce";
import { SafetyPlace } from "./safety-place";

interface Props {
  words: string;
  isSignedIn: boolean;
  /** What the person can do about it. */
  children?: ReactNode;
}

export function Message({ words, isSignedIn, children }: Props) {
  const { colors } = useTheme();
  useAnnounce(words);
  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]}>
      <ScrollView contentContainerStyle={styles.middle}>
        <Text kind="title" accessibilityRole="header" accessibilityLiveRegion="polite">
          {words}
        </Text>
        {children}
      </ScrollView>
      <View style={styles.help}>
        {isSignedIn && <SafetyPlace />}
        <Call911 />
      </View>
    </SafeAreaView>
  );
}

function Call911() {
  const { colors } = useTheme();
  const { open, hasFailed } = useLink("tel:911");
  return (
    <>
      {hasFailed && <Problem words="We couldn’t open the phone app. Dial 911 yourself." />}
      {/* Outlined, so it's easy to find and doesn't look like the thing to do next. */}
      <Pressable
        accessibilityRole="button"
        onPress={open}
        style={({ pressed }) => [
          styles.call,
          {
            backgroundColor: colors.surface,
            borderColor: colors.danger,
            opacity: pressed ? 0.85 : 1,
          },
        ]}
      >
        <Text kind="button" color="danger">
          Call 911
        </Text>
      </Pressable>
    </>
  );
}

/** Opens something outside the app, and knows when the phone couldn't. */
export function useLink(url: string) {
  const [hasFailed, setHasFailed] = useState(false);
  const open = () => {
    setHasFailed(false);
    Linking.openURL(url).catch(() => {
      setHasFailed(true);
    });
  };
  return { open, hasFailed };
}

export function Problem({ words }: { words: string }) {
  useAnnounce(words);
  return (
    <Text kind="label" accessibilityLiveRegion="polite">
      {words}
    </Text>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  middle: { flexGrow: 1, justifyContent: "center", padding: 18, gap: 14 },
  help: { paddingHorizontal: 18, paddingVertical: 14, gap: 14 },
  call: {
    minHeight: 56,
    borderRadius: 18,
    borderWidth: 2,
    paddingHorizontal: 16,
    paddingVertical: 8,
    alignItems: "center",
    justifyContent: "center",
  },
});
