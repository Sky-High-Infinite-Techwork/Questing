// The box a person types in, with its name above it.
import { type ComponentProps, type RefObject, useRef } from "react";
import { Pressable, StyleSheet, type TextInputInstance, View } from "react-native";

import { Text } from "../../../theme/text";
import { useTheme } from "../../../theme/theme";
import { TypedInput } from "../../../ui/typed-input";

interface FieldProps extends ComponentProps<typeof TypedInput> {
  label: string;
  /** Fixed words in front of what is typed. */
  start?: string;
  input?: RefObject<TextInputInstance | null>;
}

export function Field({ label, start, input, ...rest }: FieldProps) {
  const { colors, hasTypeface, textScale } = useTheme();
  const ownInput = useRef<TextInputInstance>(null);
  const field = input ?? ownInput;
  return (
    // Tapping anywhere on the box starts typing. A screen reader goes to the input itself.
    <Pressable
      accessible={false}
      onPress={() => field.current?.focus()}
      style={[styles.field, { backgroundColor: colors.surface, borderColor: colors.line }]}
    >
      <Text kind="caption" weight="bold" color="muted" accessible={false}>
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
          placeholderTextColor={`${colors.muted}CC`}
          selectionColor={colors.accent}
          submitBehavior="submit"
          style={[
            styles.input,
            { color: colors.ink, fontSize: 17 * textScale },
            hasTypeface ? { fontFamily: "NationalPark_600SemiBold" } : { fontWeight: "600" },
          ]}
          {...rest}
        />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  field: {
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 16,
    borderWidth: 1,
    gap: 4,
  },
  typed: { flexDirection: "row", alignItems: "center", gap: 8 },
  input: { flex: 1, minWidth: 0, padding: 0 },
});
