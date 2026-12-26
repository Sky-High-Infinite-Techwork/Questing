// Who a person is. Someone logging in only gives their number.
import { type RefObject, useRef } from "react";
import {
  Pressable,
  StyleSheet,
  TextInput,
  type TextInputInstance,
  type TextInputProps,
  View,
} from "react-native";

import { Text } from "../../../theme/text";
import { useTheme } from "../../../theme/theme";
import { phoneDigits, showPhone } from "./phone";

export interface Details {
  firstName: string;
  lastName: string;
  /** Up to ten digits, without the +1. */
  phone: string;
}

interface Props {
  isNew: boolean;
  details: Details;
  onChange: (change: Partial<Details>) => void;
}

/** What the contract takes. */
const LONGEST_NAME = 50;

export function DetailsStep({ isNew, details, onChange }: Props) {
  const lastName = useRef<TextInputInstance>(null);
  const phone = useRef<TextInputInstance>(null);
  return (
    <>
      {isNew && (
        <View style={styles.names}>
          <View style={styles.name}>
            <Field
              label="First name"
              value={details.firstName}
              onChangeText={(firstName) => {
                onChange({ firstName });
              }}
              onSubmitEditing={() => lastName.current?.focus()}
              autoComplete="given-name"
              autoCapitalize="words"
              maxLength={LONGEST_NAME}
              autoFocus
            />
          </View>
          <View style={styles.name}>
            <Field
              label="Last name"
              input={lastName}
              value={details.lastName}
              onChangeText={(name) => {
                onChange({ lastName: name });
              }}
              onSubmitEditing={() => phone.current?.focus()}
              autoComplete="family-name"
              autoCapitalize="words"
              maxLength={LONGEST_NAME}
            />
          </View>
        </View>
      )}
      <Field
        label="Mobile number"
        start="+1"
        input={phone}
        value={showPhone(details.phone)}
        onChangeText={(typed) => {
          onChange({ phone: phoneDigits(typed) });
        }}
        inputMode="tel"
        autoComplete="tel"
        placeholder="(307) 555-0100"
        autoFocus={!isNew}
      />
      <Text kind="caption" color="muted">
        We only text you codes and quest updates. Your number is never shown to other people.
      </Text>
    </>
  );
}

interface FieldProps extends TextInputProps {
  label: string;
  /** Fixed words in front of what is typed. */
  start?: string;
  input?: RefObject<TextInputInstance | null>;
}

function Field({ label, start, input, ...rest }: FieldProps) {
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
        <TextInput
          ref={field}
          accessibilityLabel={label}
          placeholderTextColor={colors.muted}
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
  names: { flexDirection: "row", gap: 10 },
  name: { flex: 1 },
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
