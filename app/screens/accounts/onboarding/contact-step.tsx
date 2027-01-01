// Who to alert if a person ever presses SOS. It can wait.
import { usPhone } from "@questing/shared/fields";
import { requireNativeModule } from "expo";
import { Directory, Paths } from "expo-file-system";
import { useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, type TextInputInstance, View } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";

import { Text } from "../../../theme/text";
import { useTheme } from "../../../theme/theme";
import { PickedMark } from "../../../ui/picked-mark";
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

// Only the fields used from expo-contacts 58's single-person iOS result. Expo's types promise a
// whole `name` too, but its iOS picker never sends one, only the parts the person has.
interface Picked {
  firstName?: string;
  middleName?: string;
  lastName?: string;
  nameSuffix?: string;
  nickname?: string;
  company?: string;
  phoneNumbers?: { number?: string; countryCode?: string }[];
}

interface Picker {
  presentContactPickerAsync(): Promise<Picked | null>;
}

/**
 * The picker saves the person's photo in the app's cache, and nothing else ever takes it away. Never
 * throws, because the name and number still count. What is left goes after the next pick.
 */
function deletePickedPhoto() {
  try {
    const folder = new Directory(Paths.cache, "Contacts");
    if (folder.exists) folder.delete();
  } catch {
    // There is nothing for the person to do about it.
  }
}

function pickedName(person: Picked) {
  const parts = [person.firstName, person.middleName, person.lastName, person.nameSuffix];
  const whole = parts.flatMap((part) => part?.trim() || []).join(" ");
  return (whole || person.nickname?.trim() || person.company?.trim() || "").slice(0, LONGEST_NAME);
}

// Validate the entire number. phoneDigits truncates pasted input and can turn
// an international number or an extension into a different, valid-looking number.
function pickedPhone(numbers: readonly { number?: string; countryCode?: string }[] = []) {
  for (const { number, countryCode } of numbers) {
    if (!number || (countryCode && countryCode.toLowerCase() !== "us")) continue;
    const value = number.trim();
    if (value.includes("+") && !/^\+1[^+]*$/.test(value)) continue;
    const parsed = usPhone.safeParse(value);
    if (parsed.success) return parsed.data.slice(2);
  }
  return "";
}

export function ContactStep({ contact, onChange, onBack, onNext, onSkip }: Props) {
  const { colors } = useTheme();
  const phone = useRef<TextInputInstance>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [picking, setPicking] = useState(false);
  const missing = missingFrom(contact);

  function change(next: Partial<Contact>) {
    setNotice(null);
    onChange(next);
  }

  async function pickContact() {
    setPicking(true);
    try {
      // Expo 58's legacy iOS picker returns the chosen person directly.
      // The newer API needs a separate address book lookup to read their phone.
      const picker = requireNativeModule<Picker>("ExpoContacts");
      const person = await picker.presentContactPickerAsync();
      if (!person) return;
      const number = pickedPhone(person.phoneNumbers);
      if (!number) {
        setNotice({
          words: "No US phone number found. Type one or pick someone else.",
          isProblem: true,
        });
        phone.current?.focus();
        return;
      }
      change({ name: pickedName(person), phone: number });
    } catch {
      setNotice({
        words: "Couldn’t open that contact. Type their name and phone number.",
        isProblem: true,
      });
    } finally {
      deletePickedPhoto();
      setPicking(false);
    }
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
      {/* Android's Expo picker needs READ_CONTACTS to look up the number. */}
      {Platform.OS === "ios" && (
        <Pressable
          accessibilityRole="button"
          disabled={picking}
          onPress={pickContact}
          style={[
            styles.picker,
            {
              backgroundColor: colors.surface,
              borderColor: colors.line,
              boxShadow: colors.cardShadow,
            },
          ]}
        >
          <Svg
            width={18}
            height={18}
            viewBox="0 0 24 24"
            fill="none"
            stroke={colors.accentText}
            strokeWidth={2}
          >
            <Circle cx={12} cy={8} r={4} />
            <Path d="M4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2" strokeLinecap="round" />
          </Svg>
          <Text kind="label" style={{ flexShrink: 1 }}>
            Pick from my contacts
          </Text>
        </Pressable>
      )}
      <Field
        label="Name"
        testID="contact-name"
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
        testID="contact-phone"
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
              {isPicked && <PickedMark />}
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
  picker: {
    minHeight: 48,
    paddingHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    borderRadius: 16,
    borderWidth: 1,
  },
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
