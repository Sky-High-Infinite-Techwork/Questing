// The app's text. Every word on a screen goes through this, so type stays consistent and grows
// with the phone's text size.
import { Text as PhoneText, type TextProps } from "react-native";

import type { Colors } from "./colors";
import { useTheme } from "./theme";

const typefaces = {
  regular: "NationalPark_400Regular",
  medium: "NationalPark_500Medium",
  semibold: "NationalPark_600SemiBold",
  bold: "NationalPark_700Bold",
  heavy: "NationalPark_800ExtraBold",
} as const;

type Weight = keyof typeof typefaces;

/** Used only if the typeface could not load. */
const phoneWeights = {
  regular: "400",
  medium: "500",
  semibold: "600",
  bold: "700",
  heavy: "800",
} as const;

const kinds = {
  screenTitle: { size: 28, line: 1.15, weight: "heavy" },
  title: { size: 22, line: 1.2, weight: "heavy" },
  heading: { size: 18, line: 1.25, weight: "heavy" },
  button: { size: 16, line: 1.25, weight: "heavy" },
  label: { size: 15, line: 1.35, weight: "bold" },
  /** The words under a screen's title. */
  intro: { size: 15, line: 1.45, weight: "regular" },
  body: { size: 14, line: 1.45, weight: "regular" },
  /** The smallest words on a screen, and the name on a box people type in. */
  small: { size: 13, line: 1.45, weight: "regular" },
  tab: { size: 11.5, line: 1.25, weight: "semibold" },
} as const satisfies Record<string, { size: number; line: number; weight: Weight }>;

type TextColor = {
  [Name in keyof Colors]: Name extends `card${string}` ? never : Name;
}[keyof Colors];

interface Props extends TextProps {
  kind?: keyof typeof kinds;
  weight?: Weight;
  color?: NonNullable<TextColor>;
}

export function Text({ kind = "body", weight, color = "ink", style, ...rest }: Props) {
  const { colors, hasTypeface, textScale } = useTheme();
  const { size, line, weight: usualWeight } = kinds[kind];
  const shownWeight = weight ?? usualWeight;
  return (
    <PhoneText
      style={[
        hasTypeface
          ? { fontFamily: typefaces[shownWeight] }
          : { fontWeight: phoneWeights[shownWeight] },
        {
          color: colors[color],
          fontSize: size * textScale,
          lineHeight: size * line * textScale,
        },
        style,
      ]}
      {...rest}
    />
  );
}
