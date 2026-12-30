// What the valley looks like right now. It is worked out again each minute, and when the app comes
// back to the front.
import { createContext, use, useEffect, useMemo, useState } from "react";
import { AppState } from "react-native";

import { useTheme } from "../theme/theme";
import { paint, type Scene, type Weather } from "./paint";
import { lookAt, type Season, seasonOf } from "./seasons";
import { type Sky, skyAt } from "./sun";

const MINUTE = 60_000;

/** One look all year, in place of the date's own. Only the phone run sets it, so its check of the movement never depends on the day. */
export const FixedLookContext = createContext<number | null>(null);

export interface ValleyView {
  season: Season;
  sky: Sky;
  scene: Scene;
}

export function useView(weather: Weather, isPaused: boolean): ValleyView {
  const { appearance, colorMode } = useTheme();
  const { palette } = appearance;
  const now = useNow(isPaused);
  const fixedLook = use(FixedLookContext);
  return useMemo(() => {
    const season = seasonOf(fixedLook ?? lookAt(now));
    const sky = skyAt(now);
    return { season, sky, scene: paint({ season, sky, weather, palette, colorMode }) };
  }, [colorMode, fixedLook, now, palette, weather]);
}

/** The time, kept right while the screen is in sight. */
export function useNow(isPaused: boolean): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (isPaused) return;
    const refresh = () => {
      setNow(new Date());
    };
    refresh();
    const timer = setInterval(refresh, MINUTE);
    const change = AppState.addEventListener("change", (state) => {
      if (state === "active") refresh();
    });
    return () => {
      clearInterval(timer);
      change.remove();
    };
  }, [isPaused]);
  return now;
}
