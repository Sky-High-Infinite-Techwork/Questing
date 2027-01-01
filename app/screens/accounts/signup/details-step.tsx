// Who a person is. Someone logging in only gives their number.
import { useRef } from "react";
import { StyleSheet, type TextInputInstance, View } from "react-native";

import { Text } from "../../../theme/text";
import { Field } from "../../../ui/field";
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
              testID="first-name"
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
              testID="last-name"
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
        testID="mobile-number"
        start="+1"
        input={phone}
        value={showPhone(details.phone)}
        onChangeText={(typed) => {
          onChange({ phone: phoneDigits(typed) });
        }}
        isNumber
        inputMode="tel"
        autoComplete="tel"
        placeholder="(307) 555-0100"
        autoFocus={!isNew}
      />
      <Text kind="small" color="muted">
        We only text you codes and quest updates. Your number is never shown to other people.
      </Text>
    </>
  );
}

const styles = StyleSheet.create({
  names: { flexDirection: "row", gap: 10 },
  name: { flex: 1 },
});
