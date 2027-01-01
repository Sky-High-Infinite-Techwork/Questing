// The screen reader can't see what the map draws. So while the map is still, a clear box with the pin's
// spoken name lies over each pin. Fingers go through the boxes to the map.
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { type Pin, pinBoxes } from "./pin-shapes";
import { type MapView, onScreen } from "./places";

interface Props {
  readonly pins: readonly Pin[];
  readonly textSize: number;
  readonly view: MapView;
  readonly covered: { readonly top: number; readonly bottom: number };
  readonly onOpen: (id: string) => void;
}

export function SpokenPins({ pins, textSize, view, covered, onOpen }: Props) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const boxes = pinBoxes(pins, textSize, (pin) => onScreen(pin, view, size), {
    width: size.width,
    top: covered.top,
    bottom: size.height - covered.bottom,
  });
  return (
    <View
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
      onLayout={({ nativeEvent: { layout } }) => {
        setSize({ width: layout.width, height: layout.height });
      }}
    >
      {boxes.map(({ pin, ...place }) => {
        const open = () => {
          onOpen(pin.id);
        };
        return (
          <View
            key={pin.id}
            accessible
            accessibilityRole="button"
            accessibilityLabel={pin.spoken}
            onAccessibilityTap={open}
            accessibilityActions={[{ name: "activate" }]}
            onAccessibilityAction={open}
            style={[styles.box, place]}
          />
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({ box: { position: "absolute" } });
