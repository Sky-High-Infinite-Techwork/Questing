// The colors of the four Phase 1 themes: Harbor and Sage, each in light and dark.
// The values come from the Phase 1 design. The names say what each color is for.
import type { ColorMode, Palette } from "@questing/shared/choices";

/** What is on screen now. Auto is worked out before anything is drawn. */
export type ShownMode = Exclude<ColorMode, "auto">;

export interface Colors {
  background: string;
  surface: string;
  surfaceSoft: string;
  ink: string;
  muted: string;
  line: string;
  track: string;
  segment: string;
  disabled: string;
  accent: string;
  onAccent: string;
  accentSoft: string;
  /** Links and icons on a surface. The accent itself is only for fills. */
  accentText: string;
  primary: string;
  onPrimary: string;
  good: string;
  goodSoft: string;
  /** Unpaid help and "wait" notes. */
  help: string;
  helpSoft: string;
  /** The heart on a help request. */
  care: string;
  careSoft: string;
  danger: string;
  gold: string;
  /** The tab bar where it cannot blur what is behind it. */
  dock: string;
  /** The tab bar over a blur. */
  dockGlass: string;
  dockLine: string;
  dockIcon: string;
  cardShadow: string;
  /** Dark cards fade from top to bottom. Light cards are the plain surface color. */
  cardGradient?: string;
}

export const themeColors: Record<Palette, Record<ShownMode, Colors>> = {
  harbor: {
    light: {
      background: "#F4F6FA",
      surface: "#FFFFFF",
      surfaceSoft: "#F7F9FC",
      ink: "#0B1F3A",
      muted: "#46546A",
      line: "#E4E9F1",
      track: "#E8EDF4",
      segment: "#E8EDF4",
      disabled: "#E4E9F1",
      accent: "#2563EB",
      onAccent: "#FFFFFF",
      accentSoft: "#EAF1FF",
      accentText: "#1E56D6",
      primary: "#0B1F3A",
      onPrimary: "#FFFFFF",
      good: "#0F7A4F",
      goodSoft: "#E3F5EB",
      help: "#995A06",
      helpSoft: "#FFF2DC",
      care: "#A81E48",
      careSoft: "#FFE3E9",
      danger: "#C8322B",
      gold: "#E9A21F",
      dock: "#FFFFFF",
      dockGlass: "rgba(255, 255, 255, 0.82)",
      dockLine: "rgba(11, 31, 58, 0.07)",
      dockIcon: "#66758B",
      cardShadow: "0 1px 2px rgba(11, 31, 58, 0.05), 0 10px 28px rgba(11, 31, 58, 0.07)",
    },
    dark: {
      background: "#08111F",
      surface: "#101C30",
      surfaceSoft: "#0C1828",
      ink: "#EDF2F9",
      muted: "#A0ADC1",
      line: "#1E2C44",
      track: "#1C2A41",
      segment: "#0C1828",
      disabled: "#1C2A41",
      accent: "#2F6BF0",
      onAccent: "#FFFFFF",
      accentSoft: "#142746",
      accentText: "#8FB5FF",
      primary: "#2F6BF0",
      onPrimary: "#FFFFFF",
      good: "#4FD292",
      goodSoft: "#0F2E20",
      help: "#F4B862",
      helpSoft: "#2B1E0A",
      care: "#FFA9BC",
      careSoft: "#421A2A",
      danger: "#FF7B70",
      gold: "#F2B53A",
      dock: "#13213A",
      dockGlass: "rgba(17, 30, 53, 0.8)",
      dockLine: "rgba(255, 255, 255, 0.08)",
      dockIcon: "#8A9AB2",
      cardShadow:
        "inset 0 0 0 1px rgba(150, 185, 255, 0.075), inset 0 1px 0 rgba(255, 255, 255, 0.05), 0 12px 30px rgba(0, 0, 0, 0.28)",
      cardGradient: "linear-gradient(180deg, #182B4B, #12213B 80%)",
    },
  },
  sage: {
    light: {
      background: "#F5F8F6",
      surface: "#FFFFFF",
      surfaceSoft: "#F7FAF8",
      ink: "#13201B",
      muted: "#44534C",
      line: "#E1E8E4",
      track: "#E6ECE9",
      segment: "#E6ECE9",
      disabled: "#E1E8E4",
      accent: "#0E7C5A",
      onAccent: "#FFFFFF",
      accentSoft: "#E6F3ED",
      accentText: "#0B6E4F",
      primary: "#13201B",
      onPrimary: "#FFFFFF",
      good: "#0E7C5A",
      goodSoft: "#E2F3EA",
      help: "#9A4F0B",
      helpSoft: "#FCF0E3",
      care: "#A81E48",
      careSoft: "#FFE3E9",
      danger: "#C4321F",
      gold: "#D99A1C",
      dock: "#FFFFFF",
      dockGlass: "rgba(255, 255, 255, 0.84)",
      dockLine: "rgba(19, 32, 27, 0.07)",
      dockIcon: "#5F6E67",
      cardShadow: "0 1px 2px rgba(19, 32, 27, 0.05), 0 10px 28px rgba(19, 32, 27, 0.06)",
    },
    dark: {
      background: "#0D1411",
      surface: "#151F1B",
      surfaceSoft: "#111A16",
      ink: "#EEF3F0",
      muted: "#A2AFA9",
      line: "#25322C",
      track: "#22302A",
      segment: "#111A16",
      disabled: "#22302A",
      accent: "#12835F",
      onAccent: "#FFFFFF",
      accentSoft: "#15291F",
      accentText: "#6FD3A8",
      primary: "#12835F",
      onPrimary: "#FFFFFF",
      good: "#5AD39C",
      goodSoft: "#12301F",
      help: "#F2B36F",
      helpSoft: "#2C1E0E",
      care: "#FFA9BC",
      careSoft: "#421A2A",
      danger: "#F47B6B",
      gold: "#E8B04A",
      dock: "#18231F",
      dockGlass: "rgba(23, 35, 30, 0.82)",
      dockLine: "rgba(255, 255, 255, 0.07)",
      dockIcon: "#8E9C95",
      cardShadow:
        "inset 0 0 0 1px rgba(160, 235, 200, 0.07), inset 0 1px 0 rgba(255, 255, 255, 0.04), 0 12px 30px rgba(0, 0, 0, 0.28)",
      cardGradient: "linear-gradient(180deg, #1E2F28, #182620 80%)",
    },
  },
};
