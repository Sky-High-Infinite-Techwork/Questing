// Loads something while the screen that shows it is in sight, and again when that may help.
import { useIsFocused } from "@react-navigation/native";
import { useEffect } from "react";

import { onGoodMoment } from "../outbox/good-moments";

/** The phone can't tell when our server can be reached again, so a screen asks this often. */
const RETRY = 30_000;

/** Give the same `load` each time, until something else must load. It must never reject. */
export function useKeepLoading(load: () => Promise<void>, hasNoSignal: boolean): void {
  const isInSight = useIsFocused();
  useEffect(() => {
    if (!isInSight) return;
    void load();
    return onGoodMoment(() => void load());
  }, [isInSight, load]);

  useEffect(() => {
    if (!isInSight || !hasNoSignal) return;
    const timer = setInterval(() => void load(), RETRY);
    return () => {
      clearInterval(timer);
    };
  }, [isInSight, hasNoSignal, load]);
}
