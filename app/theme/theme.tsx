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

import { type Colors, themeColors } from "./colors";

/** What a person picks in Appearance. */
export interface Appearance {
  palette: Palette;
  /** Null follows the phone. */
  colorMode: ColorMode | null;
  largerText: boolean;
}

interface Theme {
  appearance: Appearance;
  changeAppearance: (change: Partial<Appearance>) => void;
  colorMode: ColorMode;
  colors: Colors;
  /** The style of every card: its color, shadow and corners. */
  card: ViewStyle;
  /** False when the typeface could not load, so text uses the phone's own. */
  hasTypeface: boolean;
  /** Multiplies font sizes, on top of the phone's own text size setting. */
  textScale: number;
}

const firstAppearance: Appearance = { palette: "harbor", colorMode: null, largerText: false };

/** How big "Larger" text is. A phone already set to bigger text than this keeps its own size. */
const LARGER_TEXT = 1.24;

const ThemeContext = createContext<Theme | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [appearance, setAppearance] = useState(firstAppearance);
  const phoneMode = useColorScheme() === "dark" ? "dark" : "light";
  const { fontScale } = useWindowDimensions();
  const [fontsLoaded, fontError] = useFonts({
    NationalPark_400Regular,
    NationalPark_500Medium,
    NationalPark_600SemiBold,
    NationalPark_700Bold,
    NationalPark_800ExtraBold,
  });

  // Keyboards, alerts and date pickers belong to the phone. This makes them match the choice.
  useEffect(() => {
    PhoneAppearance.setColorScheme(appearance.colorMode ?? "unspecified");
  }, [appearance.colorMode]);

  const theme = useMemo<Theme>(() => {
    const colorMode = appearance.colorMode ?? phoneMode;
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
      hasTypeface: fontsLoaded,
      textScale: appearance.largerText ? Math.max(1, LARGER_TEXT / fontScale) : 1,
    };
  }, [appearance, fontScale, fontsLoaded, phoneMode]);

  // The typeface ships inside the app, so this lasts a moment. It keeps text from changing shape.
  if (!fontsLoaded && !fontError) {
    return <View style={{ flex: 1, backgroundColor: theme.colors.background }} />;
  }
  return <ThemeContext value={theme}>{children}</ThemeContext>;
}

export function useTheme(): Theme {
  const theme = use(ThemeContext);
  if (!theme) throw new Error("useTheme needs a ThemeProvider above it.");
  return theme;
}
