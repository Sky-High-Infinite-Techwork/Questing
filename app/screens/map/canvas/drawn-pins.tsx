// Pins the map draws itself, so they never trail it. The screen reader can't see those, so a clear box
// with the pin's spoken name lies over each one while the map is still. Touches go through to the map.
import { GeoJSONSource, Images, type ImagesProps, Layer } from "@maplibre/maplibre-react-native";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { type MapSpot, type MapView, onScreen } from "./places";

export interface DrawnPin extends MapSpot {
  readonly name: string;
  readonly words: string;
  readonly icon: string;
}

export function DrawnPins({
  pins,
  icons,
  onOpen,
}: {
  readonly pins: readonly DrawnPin[];
  readonly icons: ImagesProps["images"];
  readonly onOpen: (name: string) => void;
}) {
  return (
    <>
      <Images images={icons} />
      <GeoJSONSource
        id="pins"
        data={{
          type: "FeatureCollection",
          features: pins.map(({ lat, lng, name, words, icon }) => ({
            type: "Feature",
            properties: { name, words, icon },
            geometry: { type: "Point", coordinates: [lng, lat] },
          })),
        }}
        // A pin is 44 points wide by itself. The library's own 22 around a finger would reach the pins beside it.
        hitbox={{ top: 1, right: 1, bottom: 1, left: 1 }}
        onPress={({ nativeEvent }) => {
          const name: unknown = nativeEvent.features[0]?.properties?.["name"];
          if (typeof name === "string") onOpen(name);
        }}
      >
        <Layer
          id="pins"
          type="symbol"
          layout={{
            "icon-image": ["get", "icon"],
            "icon-anchor": "bottom",
            // The very tip's middle is on the spot.
            "icon-offset": [0, 2],
            "icon-allow-overlap": true,
            "icon-ignore-placement": true,
            "text-field": ["get", "words"],
            "text-font": ["Letters"],
            "text-size": 13,
            "text-offset": [0, -1.92],
            "text-allow-overlap": true,
            "text-ignore-placement": true,
            // A pin still shows when its letters can't.
            "text-optional": true,
          }}
        />
      </GeoJSONSource>
    </>
  );
}

export function SpokenPins({
  pins,
  view,
  onOpen,
}: {
  readonly pins: readonly DrawnPin[];
  readonly view: MapView;
  readonly onOpen: (name: string) => void;
}) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  return (
    <View
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
      onLayout={({ nativeEvent }) => {
        setSize(nativeEvent.layout);
      }}
    >
      {pins.map((pin) => {
        const { x, y } = onScreen(pin, view, size);
        if (x < 0 || y < 0 || x > size.width || y > size.height) return null;
        return (
          <View
            key={pin.name}
            accessible
            accessibilityRole="button"
            accessibilityLabel={pin.name}
            onAccessibilityTap={() => {
              onOpen(pin.name);
            }}
            accessibilityActions={[{ name: "activate" }]}
            onAccessibilityAction={() => {
              onOpen(pin.name);
            }}
            style={[styles.box, { left: x - 22, top: y - 42 }]}
          />
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({ box: { position: "absolute", width: 44, height: 44 } });
