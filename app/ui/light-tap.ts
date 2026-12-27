// The light tap a person feels in their hand. The phone's own touch settings can turn it off.
import { impactAsync, ImpactFeedbackStyle } from "expo-haptics";

export function lightTap() {
  impactAsync(ImpactFeedbackStyle.Light).catch(() => {
    // A phone that can't do it stays still. What the person tapped goes on either way.
  });
}
