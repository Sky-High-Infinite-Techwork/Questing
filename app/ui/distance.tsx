// How far someone will go for work, in whole miles. There is no limit. It is typed, stepped or
// picked from the common ones.
import { useRef, useState } from "react";
import {
  AccessibilityInfo,
  Pressable,
  StyleSheet,
  type TextInputInstance,
  useWindowDimensions,
  View,
} from "react-native";
import Svg, { Path } from "react-native-svg";

import { Text } from "../theme/text";
import { useTheme } from "../theme/theme";
import { TypedInput } from "./typed-input";

const COMMON = [25, 50, 100, 250, 500];

/** Where minus stops. A shorter distance can still be typed. */
const NEAREST = 5;

/** The most the server can keep is a little more, so whatever fits here is always taken. */
const MOST_DIGITS = 9;
const MOST = 10 ** MOST_DIGITS - 1;

/** Big enough to read, and small enough for the longest number to fit. */
const NUMBER_SIZE = 26;
const UNIT_SIZE = 18;

/** How wide a digit is, for each point of its size. */
const DIGIT = 0.62;
/** Room for the cursor beside the number. */
const CURSOR = 0.3;

/** Whole miles with commas, like 1,250. */
export function showMiles(miles: number): string {
  return String(miles).replace(/\B(?=(\d{3})+$)/g, ",");
}

/** The farther it is, the bigger the step. */
function stepFrom(miles: number): number {
  if (miles < 50) return 5;
  if (miles < 100) return 10;
  if (miles < 250) return 25;
  if (miles < 500) return 50;
  if (miles < 1000) return 100;
  return 250;
}

/** The next round number up. */
function farther(miles: number): number {
  const step = stepFrom(miles);
  return Math.min(MOST, (Math.floor(miles / step) + 1) * step);
}

/** The next round number down. */
function nearer(miles: number): number {
  const step = stepFrom(miles - 1);
  return Math.max(NEAREST, (Math.ceil(miles / step) - 1) * step);
}

interface Props {
  miles: number;
  onChange: (miles: number) => void;
}

export function DistancePicker({ miles, onChange }: Props) {
  const { colors, textScale } = useTheme();
  const { fontScale } = useWindowDimensions();
  // Cleared on the way to another number. If nothing is typed, the last one comes back.
  const [isEmpty, setIsEmpty] = useState(false);
  // Three big buttons in a row, so three digits always have room.
  const chipWidth = textScale * fontScale > 1.5 ? "30%" : "17%";

  function pick(next: number) {
    setIsEmpty(false);
    onChange(next);
  }

  function step(next: number) {
    pick(next);
    // The number is not where a screen reader is, so it is read out.
    AccessibilityInfo.announceForAccessibility(`${showMiles(next)} miles`);
  }

  function stepButton(label: string, line: string, next: number, isPossible: boolean) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        disabled={!isPossible}
        onPress={() => {
          step(next);
        }}
        style={({ pressed }) => [
          styles.step,
          {
            backgroundColor: colors.surfaceSoft,
            borderColor: colors.line,
            opacity: !isPossible ? 0.4 : pressed ? 0.85 : 1,
          },
        ]}
      >
        <Svg width={18} height={18} viewBox="0 0 24 24">
          <Path d={line} stroke={colors.ink} strokeWidth={2.8} strokeLinecap="round" />
        </Svg>
      </Pressable>
    );
  }

  return (
    <View style={styles.picker}>
      <View style={styles.row}>
        {stepButton("Less distance", "M5 12h14", nearer(miles), miles > NEAREST)}
        <TypedDistance
          shown={isEmpty ? "" : showMiles(miles)}
          onType={(digits) => {
            setIsEmpty(digits === "");
            if (digits !== "") onChange(Number(digits));
          }}
          onDone={() => {
            setIsEmpty(false);
          }}
        />
        {stepButton("More distance", "M12 5v14M5 12h14", farther(miles), miles < MOST)}
      </View>
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel="Common distances in miles"
        style={styles.chips}
      >
        {COMMON.map((common) => {
          const isPicked = common === miles;
          return (
            <Pressable
              key={common}
              accessibilityRole="radio"
              accessibilityLabel={`${String(common)} miles`}
              accessibilityState={{ checked: isPicked }}
              onPress={() => {
                pick(common);
              }}
              style={[
                styles.chip,
                {
                  flexBasis: chipWidth,
                  backgroundColor: isPicked ? colors.accentSoft : colors.surface,
                  borderColor: isPicked ? colors.accent : colors.line,
                },
              ]}
            >
              <Text weight="bold" color={isPicked ? "accentText" : "ink"}>
                {common}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

interface TypedProps {
  shown: string;
  /** Gets only digits, and none in front that say nothing. */
  onType: (digits: string) => void;
  onDone: () => void;
}

function TypedDistance({ shown, onType, onDone }: TypedProps) {
  const { colors, hasTypeface, textScale } = useTheme();
  const { fontScale } = useWindowDimensions();
  const input = useRef<TextInputInstance>(null);
  const [isTyping, setIsTyping] = useState(false);
  const [room, setRoom] = useState(Infinity);

  const scale = textScale * fontScale;
  const widths = shown.length * DIGIT + CURSOR;
  const unitWidth = UNIT_SIZE * scale * 1.5;
  const size = Math.min(NUMBER_SIZE * scale, (room - unitWidth - styles.typed.gap) / widths);

  function type(typed: string) {
    const digits = typed.replace(/\D/g, "").replace(/^0+/, "");
    if (digits.length <= MOST_DIGITS) onType(digits);
  }

  return (
    // Tapping anywhere on the box starts typing. A screen reader goes to the input itself.
    <Pressable
      accessible={false}
      onPress={() => input.current?.focus()}
      style={[
        styles.box,
        {
          backgroundColor: colors.surfaceSoft,
          borderColor: isTyping ? colors.accent : colors.line,
        },
      ]}
    >
      <View
        testID="typed distance"
        onLayout={({ nativeEvent }) => {
          setRoom(nativeEvent.layout.width);
        }}
        style={styles.typed}
      >
        <TypedInput
          ref={input}
          accessibilityLabel="How far you will go, in miles"
          value={shown}
          onChangeText={type}
          onFocus={() => {
            setIsTyping(true);
          }}
          onBlur={() => {
            setIsTyping(false);
            onDone();
          }}
          isNumber
          inputMode="numeric"
          autoComplete="off"
          selectTextOnFocus
          selectionColor={colors.accent}
          style={[
            styles.number,
            {
              color: colors.ink,
              // The phone makes the size bigger by its own text setting.
              fontSize: size / fontScale,
              width: Math.max(widths, 1.4) * size,
            },
            hasTypeface ? { fontFamily: "NationalPark_800ExtraBold" } : { fontWeight: "800" },
          ]}
        />
        <Text kind="heading" color="muted" accessible={false}>
          mi
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  picker: { gap: 10 },
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  step: {
    width: 44,
    height: 44,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  box: {
    flex: 1,
    minWidth: 0,
    minHeight: 48,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 6,
    justifyContent: "center",
  },
  typed: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 },
  number: { padding: 0, textAlign: "right", letterSpacing: -0.5, fontVariant: ["tabular-nums"] },
  // The 320-wide signup screen gives the choices 242 points: five targets and four 5-point gaps fit.
  chips: { flexDirection: "row", flexWrap: "wrap", rowGap: 7, columnGap: 5 },
  chip: {
    flexGrow: 1,
    minWidth: 44,
    minHeight: 44,
    borderRadius: 22,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
});
