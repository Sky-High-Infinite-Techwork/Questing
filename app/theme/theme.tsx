// The theme every screen paints with: the person's colors and text size, and the app's typeface.
import { NationalPark_400Regular } from "@expo-google-fonts/national-park/400Regular";
import { NationalPark_500Medium } from "@expo-google-fonts/national-park/500Medium";
import { NationalPark_600SemiBold } from "@expo-google-fonts/national-park/600SemiBold";
import { NationalPark_700Bold } from "@expo-google-fonts/national-park/700Bold";
import { NationalPark_800ExtraBold } from "@expo-google-fonts/national-park/800ExtraBold";
import { useFonts } from "@expo-google-fonts/national-park/useFonts";
import type { ColorMode, Palette } from "@questing/shared/choices";
import { createContext, type ReactNode, use, useEffect, useMemo, useState } from "react";
import {
  Appearance as PhoneAppearance,
  useColorScheme,
  useWindowDimensions,
  View,
  type ViewStyle,
} from "react-native";

import { type Colors, type ShownMode, themeColors } from "./colors";
import { ReduceMotionContext, usePhoneReduceMotion } from "./motion";

/** What a person picks in Appearance. */
export interface Appearance {
  palette: Palette;
  colorMode: ColorMode;
  largerText: boolean;
}

interface Theme {
  appearance: Appearance;
  changeAppearance: (change: Partial<Appearance>) => void;
  colorMode: ShownMode;
  colors: Colors;
  /** The style of every card: its color, shadow and corners. */
  card: ViewStyle;
  /** The look of a main button that can be tapped: its color, edges and glow. */
  mainButton: ViewStyle;
  /** False when the typeface could not load, so text uses the phone's own. */
  hasTypeface: boolean;
  /** Multiplies font sizes, on top of the phone's own text size setting. */
  textScale: number;
}

const firstAppearance: Appearance = { palette: "harbor", colorMode: "auto", largerText: false };

/** How big "Larger" text is. A phone already set to bigger text than this keeps its own size. */
const LARGER_TEXT = 1.24;

const ThemeContext = createContext<Theme | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [appearance, setAppearance] = useState(firstAppearance);
  const picked = appearance.colorMode;
  const phoneMode = useColorScheme() === "dark" ? "dark" : "light";
  const { fontScale } = useWindowDimensions();
  const reduceMotion = usePhoneReduceMotion();
  const [fontsLoaded, fontError] = useFonts({
    NationalPark_400Regular,
    NationalPark_500Medium,
    NationalPark_600SemiBold,
    NationalPark_700Bold,
    NationalPark_800ExtraBold,
  });

  // Keyboards, alerts and date pickers belong to the phone. This makes them match the choice.
  useEffect(() => {
    PhoneAppearance.setColorScheme(picked === "auto" ? "unspecified" : picked);
  }, [picked]);

  const theme = useMemo<Theme>(() => {
    const colorMode = picked === "auto" ? phoneMode : picked;
    const colors = themeColors[appearance.palette][colorMode];
    return {
      appearance,
      changeAppearance: (change) => {
        setAppearance((current) => ({ ...current, ...change }));
      },
      colorMode,
      colors,
      card: {
        backgroundColor: colors.surface,
        backgroundImage: colors.cardGradient,
        borderRadius: 24,
        boxShadow: colors.cardShadow,
      },
      mainButton: {
        backgroundColor: colors.primary,
        boxShadow: `inset 0 1px 0 rgba(255, 255, 255, 0.22), inset 0 -1px 0 rgba(0, 0, 0, 0.14), 0 8px 20px -8px ${colors.accent}B3`,
      },
      hasTypeface: fontsLoaded,
      textScale: appearance.largerText ? Math.max(1, LARGER_TEXT / fontScale) : 1,
    };
  }, [appearance, fontScale, fontsLoaded, phoneMode, picked]);

  // The typeface ships inside the app, so this lasts a moment. It keeps text from changing shape.
  if (!fontsLoaded && !fontError) {
    return <View style={{ flex: 1, backgroundColor: theme.colors.background }} />;
  }
  return (
    <ReduceMotionContext value={reduceMotion}>
      <ThemeContext value={theme}>{children}</ThemeContext>
    </ReduceMotionContext>
  );
}

export function useTheme(): Theme {
  const theme = use(ThemeContext);
  if (!theme) throw new Error("useTheme needs a ThemeProvider above it.");
  return theme;
}
