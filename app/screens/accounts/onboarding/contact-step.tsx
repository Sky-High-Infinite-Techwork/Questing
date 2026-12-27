// Who to alert if a person ever presses SOS. It can wait.
import { usPhone } from "@questing/shared/fields";
import { useRef, useState } from "react";
import { Pressable, StyleSheet, type TextInputInstance, View } from "react-native";

import { Text } from "../../../theme/text";
import { useTheme } from "../../../theme/theme";
import { phoneDigits, showPhone } from "../signup/phone";
import { NEW_STEPS, type Notice, StepFrame } from "../signup/step-frame";
import { Field } from "../signup/text-field";

export interface Contact {
  name: string;
  /** Up to ten digits, without the +1. */
  phone: string;
  relationship: string | null;
}

interface Props {
  contact: Contact;
  onChange: (change: Partial<Contact>) => void;
  onBack: () => void;
  onNext: () => void;
  onSkip: () => void;
}

const RELATIONSHIPS = ["Parent", "Partner", "Friend", "Sibling"];

/** What the contract takes. */
const LONGEST_NAME = 100;

function missingFrom({ name, phone, relationship }: Contact): string | null {
  if (!name.trim() || phone.length < 10) return "Add a name and phone number, or skip for now";
  if (!usPhone.safeParse(phone).success) return "That number doesn’t look right. Check it again.";
  if (relationship === null) return "Pick how you know them, or skip for now";
  return null;
}

export function ContactStep({ contact, onChange, onBack, onNext, onSkip }: Props) {
  const { colors } = useTheme();
  const phone = useRef<TextInputInstance>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const missing = missingFrom(contact);

  function change(next: Partial<Contact>) {
    setNotice(null);
    onChange(next);
  }

  return (
    <StepFrame
      at={5}
      of={NEW_STEPS}
      title="Emergency contact"
      about="If you ever press SOS, we alert this person with your live location. It never calls 911 for you."
      notice={notice}
      onBack={onBack}
      gap={14}
      button={{
        label: "Continue",
        isReady: missing === null,
        onPress: () => {
          if (missing === null) onNext();
          else setNotice({ words: missing, isProblem: true });
        },
      }}
    >
      <Field
        label="Name"
        value={contact.name}
        onChangeText={(name) => {
          change({ name });
        }}
        onSubmitEditing={() => phone.current?.focus()}
        // This is someone else, so the phone must not offer the person's own name or number.
        autoComplete="off"
        autoCapitalize="words"
        maxLength={LONGEST_NAME}
        placeholder="Who should we alert?"
      />
      <Field
        label="Phone"
        input={phone}
        value={showPhone(contact.phone)}
        onChangeText={(typed) => {
          change({ phone: phoneDigits(typed) });
        }}
        isNumber
        inputMode="tel"
        autoComplete="off"
        placeholder="(307) 555-0100"
      />
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel="Relationship"
        style={styles.relationships}
      >
        {RELATIONSHIPS.map((relationship) => {
          const isPicked = relationship === contact.relationship;
          return (
            <Pressable
              key={relationship}
              accessibilityRole="radio"
              accessibilityState={{ checked: isPicked }}
              onPress={() => {
                change({ relationship });
              }}
              style={[
                styles.relationship,
                {
                  backgroundColor: isPicked ? colors.accentSoft : colors.surface,
                  borderColor: isPicked ? colors.accent : colors.line,
                },
              ]}
            >
              <Text weight="bold" color={isPicked ? "accentText" : "ink"}>
                {relationship}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <Pressable accessibilityRole="button" onPress={onSkip} style={styles.skip}>
        <Text weight="bold" color="muted">
          Skip for now
        </Text>
      </Pressable>
    </StepFrame>
  );
}

const styles = StyleSheet.create({
  relationships: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  relationship: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 22,
    borderWidth: 1,
    justifyContent: "center",
  },
  skip: { alignSelf: "flex-start", minHeight: 44, justifyContent: "center", marginVertical: -10 },
});
