// Who to alert if a person ever presses SOS. It can wait.
import { usPhone } from "@questing/shared/fields";
import { requireNativeModule } from "expo";
import { useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, type TextInputInstance, View } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";

import { Text } from "../../../theme/text";
import { useTheme } from "../../../theme/theme";
import { phoneDigits, showPhone } from "../signup/phone";
import { NEW_STEPS, type Notice, StepFrame } from "../signup/step-frame";
import { Field } from "../signup/text-field";
import { deletePickedPhoto } from "./picked-photo";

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
 * What belongs to the character before it: skin tones, joiners, accents, flag tags, half a
 * character, and the Korean, Thai, Lao and Japanese pieces that Unicode doesn't count as marks.
 */
const JOINS_ON =
  /^[\p{M}\p{Emoji_Modifier}\p{Cs}\u200d\u{e0020}-\u{e007f}\u1160-\u11ff\u0e33\u0eb3\uff9e\uff9f]/u;
const PICTURE = /^\p{Extended_Pictographic}/u;
const PICTURE_AND_JOINER_AT_END = /\p{Extended_Pictographic}[\p{M}\p{Emoji_Modifier}]*\u200d$/u;
const HALF_A_PAIR = /^\p{Cs}/u;
const FLAG_LETTER = /^\p{Regional_Indicator}/u;
const FLAG_LETTERS_AT_END = /\p{Regional_Indicator}+$/u;

/**
 * Cuts a name to what the contract takes, and never through the middle of an emoji.
 * A name that already fits stays exactly as it is.
 */
function cutName(name: string) {
  if (name.length <= LONGEST_NAME) return name;
  let end = LONGEST_NAME;
  const isInside = () => {
    const kept = name.slice(0, end);
    const rest = name.slice(end);
    if (JOINS_ON.test(rest)) return true;
    // A joiner also ends whole letters in some languages, like Malayalam. It only
    // holds two halves together with a picture on both sides.
    if (PICTURE.test(rest) && PICTURE_AND_JOINER_AT_END.test(kept)) return true;
    // Two letters make one flag, so an odd one out has lost its other half.
    const letters = FLAG_LETTERS_AT_END.exec(kept)?.[0] ?? "";
    return FLAG_LETTER.test(rest) && Array.from(letters).length % 2 === 1;
  };
  while (end > 0 && isInside()) end -= 1;
  // One letter with a hundred marks on it has no better place to cut. Part of it beats an empty name.
  if (end === 0) end = HALF_A_PAIR.test(name.slice(LONGEST_NAME)) ? LONGEST_NAME - 1 : LONGEST_NAME;
  return name.slice(0, end);
}

function pickedName(person: Picked) {
  const parts = [person.firstName, person.middleName, person.lastName, person.nameSuffix];
  const whole = parts.flatMap((part) => part?.trim() || []).join(" ");
  return cutName(whole || person.nickname?.trim() || person.company?.trim() || "");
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
  // Two presses can land before `picking` turns the button off.
  const isPicking = useRef(false);
  const missing = missingFrom(contact);

  function change(next: Partial<Contact>) {
    setNotice(null);
    onChange(next);
  }

  async function pickContact() {
    if (isPicking.current) return;
    isPicking.current = true;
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
      isPicking.current = false;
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
