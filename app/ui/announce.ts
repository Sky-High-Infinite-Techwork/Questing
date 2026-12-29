// Reads new words out loud on an iPhone with a screen reader on. Android reads a live region by
// itself, so give the same words accessibilityLiveRegion="polite" too.
import { useEffect } from "react";
import { AccessibilityInfo, Platform } from "react-native";

export function useAnnounce(words: string | undefined) {
  useEffect(() => {
    if (Platform.OS === "ios" && words) AccessibilityInfo.announceForAccessibility(words);
  }, [words]);
}
