// White words over the sky. They stay readable when the sun or moon passes behind them.
import type { ComponentProps } from "react";
import { StyleSheet, View } from "react-native";

import { Text } from "../theme/text";

/** Thick enough to read over the moon with one shadow. */
const BIG = ["screenTitle", "heading"];

export function SkyText({ style, ...rest }: ComponentProps<typeof Text>) {
  const words = [styles.words, style];
  const main = <Text {...rest} style={words} />;
  if (rest.kind && BIG.includes(rest.kind)) return main;
  // A phone draws one shadow per text, which is too faint for thin words. Two more sit behind them.
  return (
    <View>
      <View
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {[1.5, 3].map((textShadowRadius) => (
          <View key={textShadowRadius} style={StyleSheet.absoluteFill}>
            <Text {...rest} style={[words, { textShadowRadius }]} />
          </View>
        ))}
      </View>
      {main}
    </View>
  );
}

const styles = StyleSheet.create({
  words: {
    color: "#FFFFFF",
    textShadowColor: "rgba(3, 12, 34, 0.95)",
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: 4,
  },
});
