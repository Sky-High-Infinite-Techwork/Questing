// The colors of Harbor, the one Phase 1 theme, in light and in dark.
// The values come from the Phase 1 design. The names say what each color is for.
import type { ColorMode } from "@questing/shared/choices";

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

export const themeColors: Record<ShownMode, Colors> = {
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
};

/** The ground on the map before its picture arrives. The same as the land in server/maps/style/colors.ts. */
export const mapLand: Record<ShownMode, string> = { light: "#EAF0F7", dark: "#0B1626" };
