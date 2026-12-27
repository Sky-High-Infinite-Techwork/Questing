// The six boxes for the code from the text message.
import { Pressable, StyleSheet, TextInput, View } from "react-native";

import { Text } from "../../../theme/text";
import { useTheme } from "../../../theme/theme";

export const CODE_LENGTH = 6;
const places = Array.from({ length: CODE_LENGTH }, (_, place) => place);

interface Props {
  code: string;
  isChecking: boolean;
  onChange: (code: string) => void;
  onResend: () => void;
}

export function CodeStep({ code, isChecking, onChange, onResend }: Props) {
  const { colors } = useTheme();

  function edge(place: number) {
    if (place === code.length && !isChecking) return colors.accent;
    return place < code.length ? colors.ink : colors.line;
  }

  return (
    <>
      <View>
        <View
          style={styles.boxes}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          {places.map((place) => (
            <View
              key={place}
              style={[styles.box, { backgroundColor: colors.surface, borderColor: edge(place) }]}
            >
              <Text kind="title">{code[place] ?? ""}</Text>
            </View>
          ))}
        </View>
        {/* One clear input lies over the boxes, so pasting and the phone's own code fill work. */}
        <TextInput
          accessibilityLabel="6-digit code"
          value={code}
          onChangeText={(typed) => {
            // Temporary (PR 309): how many numbers the app heard, never which.
            if (process.env.EXPO_PUBLIC_QUESTING_JOURNEY) {
              fetch(`http://localhost:4310/heard-${String(typed.length)}`).catch(() => null);
            }
            onChange(typed.replace(/\D/g, "").slice(0, CODE_LENGTH));
          }}
          inputMode="numeric"
          autoComplete="one-time-code"
          autoFocus
          caretHidden
          style={[StyleSheet.absoluteFill, styles.input]}
        />
      </View>
      {isChecking ? (
        <View style={styles.under}>
          <Text weight="bold" color="accentText" accessibilityLiveRegion="polite">
            Checking your code
          </Text>
        </View>
      ) : (
        <Pressable accessibilityRole="button" onPress={onResend} style={styles.under}>
          <Text weight="bold" color="accentText">
            Send a new code
          </Text>
        </Pressable>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  boxes: { flexDirection: "row", gap: 8 },
  box: {
    flex: 1,
    minHeight: 58,
    borderRadius: 14,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
  },
  // Clear words, not a clear view: an iPhone ignores taps on a view that is see-through.
  input: { color: "transparent", padding: 0 },
  under: { alignSelf: "flex-start", minHeight: 44, justifyContent: "center", marginVertical: -8 },
});
