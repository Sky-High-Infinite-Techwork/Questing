// The box a person types in, with its name above it and what is wrong below it.
import { type ComponentProps, type RefObject, useRef, useState } from "react";
import { Pressable, StyleSheet, type TextInputInstance, View } from "react-native";

import { Text } from "../theme/text";
import { useTheme } from "../theme/theme";
import { useAnnounce } from "./announce";
import { TypedInput } from "./typed-input";

interface Props extends Omit<ComponentProps<typeof TypedInput>, "ref"> {
  label: string;
  /** Fixed words in front of what is typed. */
  start?: string;
  /** A line under the box that helps. A problem takes its place. */
  help?: string;
  /** What is wrong with what was typed, and what to do. */
  problem?: string | undefined;
  input?: RefObject<TextInputInstance | null>;
}

export function Field({ label, start, help, problem, input, onFocus, onBlur, ...rest }: Props) {
  const { colors, hasTypeface, textScale } = useTheme();
  const [isTyping, setIsTyping] = useState(false);
  const ownInput = useRef<TextInputInstance>(null);
  const field = input ?? ownInput;
  useAnnounce(problem);

  const edge = problem ? colors.danger : isTyping ? colors.accent : colors.line;
  const under = problem ?? help;
  const fontSize = (rest.multiline ? 16 : 17) * textScale;

  return (
    <View style={styles.area}>
      {/* Tapping anywhere on the box starts typing. A screen reader goes to the input itself. */}
      <Pressable
        accessible={false}
        onPress={() => field.current?.focus()}
        style={[
          styles.box,
          { backgroundColor: colors.surface, borderColor: edge },
          // A second line around the first, so the box never changes size.
          (isTyping || problem) && { boxShadow: `0 0 0 1px ${edge}` },
        ]}
      >
        <Text kind="small" weight="bold" color="muted" accessible={false}>
          {label}
        </Text>
        <View style={styles.typed}>
          {start !== undefined && (
            <Text kind="heading" weight="semibold" color="muted">
              {start}
            </Text>
          )}
          <TypedInput
            ref={field}
            accessibilityLabel={label}
            accessibilityHint={under}
            placeholderTextColor={`${colors.muted}CC`}
            selectionColor={colors.accent}
            submitBehavior={rest.multiline ? "newline" : "submit"}
            onFocus={(event) => {
              setIsTyping(true);
              onFocus?.(event);
            }}
            onBlur={(event) => {
              setIsTyping(false);
              onBlur?.(event);
            }}
            style={[
              styles.input,
              { color: colors.ink, fontSize },
              rest.multiline && { minHeight: fontSize * 1.45 * 3, textAlignVertical: "top" },
              hasTypeface ? { fontFamily: "NationalPark_600SemiBold" } : { fontWeight: "600" },
            ]}
            {...rest}
          />
        </View>
      </Pressable>
      {under !== undefined && (
        <Text
          kind="small"
          weight={problem ? "bold" : "regular"}
          color={problem ? "danger" : "muted"}
          accessibilityLiveRegion="polite"
          style={styles.under}
        >
          {under}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  area: { gap: 6 },
  box: { paddingVertical: 10, paddingHorizontal: 14, borderRadius: 16, borderWidth: 1, gap: 4 },
  typed: { flexDirection: "row", alignItems: "center", gap: 8 },
  input: { flex: 1, minWidth: 0, padding: 0 },
  under: { paddingHorizontal: 2 },
});
