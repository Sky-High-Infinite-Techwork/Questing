// The pins, drawn by the map itself so they never trail it. Each is a picture from pin-pictures.ts with its
// words written over it, so words stay sharp and can say anything.
import { GeoJSONSource, Images, Layer } from "@maplibre/maplibre-react-native";
import { useMemo } from "react";

import { themeColors } from "../../../theme/colors";
import type { MapStyle } from "./map-files";
import { pinPictures } from "./pin-pictures";
import {
  BODY_MIDDLE,
  BUBBLE_MIDDLE,
  BUBBLE_WORDS,
  HEART,
  type Pin,
  PICTURE_HEIGHT,
  pictureName,
  pinUnder,
  WORDS,
} from "./pin-shapes";
import { type MapLook, onScreen } from "./places";

interface Props {
  readonly pins: readonly Pin[];
  readonly look: MapLook;
  readonly textSize: number;
  readonly zoom: number;
  readonly onOpen: (id: string) => void;
}

type SymbolLayer = Extract<MapStyle["layers"][number], { type: "symbol" }>;

/** From the lowest to the highest. */
const layers: { id: string; filter: NonNullable<SymbolLayer["filter"]> }[] = [
  { id: "pins", filter: ["!", ["in", ["get", "look"], ["literal", ["live", "picked"]]]] },
  { id: "live-pin", filter: ["==", ["get", "look"], "live"] },
  { id: "picked-pin", filter: ["==", ["get", "look"], "picked"] },
];

const isBubble: ["==", ["get", "look"], "bubble"] = ["==", ["get", "look"], "bubble"];

export function DrawnPins({ pins, look, textSize, zoom, onOpen }: Props) {
  const images = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(pinPictures[look]).map(([name, picture]) => [`${look}-${name}`, picture]),
      ),
    [look],
  );
  const data = useMemo(() => asFeatures(pins, look), [pins, look]);
  const colors = themeColors[look];
  const layout: NonNullable<SymbolLayer["layout"]> = {
    "icon-image": ["get", "picture"],
    "icon-size": textSize,
    "icon-offset": [
      "case",
      isBubble,
      ["literal", [0, -BUBBLE_MIDDLE]],
      ["literal", [0, -PICTURE_HEIGHT / 2]],
    ],
    "icon-allow-overlap": true,
    "icon-ignore-placement": true,
    "text-field": ["format", ["get", "words"], {}, ["get", "secondLine"], { "font-scale": 0.77 }],
    "text-font": ["Noto Sans Medium"],
    "text-size": ["case", isBubble, BUBBLE_WORDS * textSize, WORDS * textSize],
    "text-offset": [
      "case",
      isBubble,
      ["literal", [0, -BUBBLE_MIDDLE / BUBBLE_WORDS]],
      ["get", "hasHeart"],
      ["literal", [HEART / 2 / WORDS, -BODY_MIDDLE / WORDS]],
      ["!=", ["get", "secondLine"], ""],
      // The small second line makes the two sit too high.
      ["literal", [0, (1.2 - BODY_MIDDLE) / WORDS]],
      ["literal", [0, -BODY_MIDDLE / WORDS]],
    ],
    "text-line-height": 1,
    "text-max-width": 30,
    "text-allow-overlap": true,
    "text-ignore-placement": true,
    // A pin still shows when its words can't.
    "text-optional": true,
    // No "symbol-sort-key": with it the map draws every pin by itself, and a simulated Android nearly stopped.
  };
  const paint: NonNullable<SymbolLayer["paint"]> = {
    "text-color": [
      "match",
      ["get", "look"],
      "help",
      colors.care,
      "booked",
      colors.good,
      "live",
      colors.surface,
      ["picked", "bubble"],
      colors.onPrimary,
      colors.ink,
    ],
    "icon-opacity": ["get", "opacity"],
    "text-opacity": ["get", "opacity"],
  };
  return (
    <>
      <Images images={images} />
      <GeoJSONSource
        id="pins"
        data={data}
        // The library's own 22 points around a finger would reach the pins beside it.
        hitbox={{ top: 1, right: 1, bottom: 1, left: 1 }}
        onPress={({ nativeEvent: { features, lngLat } }) => {
          const ids = new Set(features.map(({ properties }) => properties?.["id"] as unknown));
          const finger = { lng: lngLat[0], lat: lngLat[1], zoom };
          const placeOf = (pin: Pin) => onScreen(pin, finger, { width: 0, height: 0 });
          const near = pins.filter(({ id }) => ids.has(id));
          const pin = pinUnder(near, { x: 0, y: 0 }, textSize, placeOf);
          if (pin) onOpen(pin.id);
        }}
      >
        {layers.map(({ id, filter }) => (
          <Layer key={id} id={id} type="symbol" filter={filter} layout={layout} paint={paint} />
        ))}
      </GeoJSONSource>
    </>
  );
}

function asFeatures(pins: readonly Pin[], look: MapLook): GeoJSON.FeatureCollection {
  const fromNorth = [...pins].sort((one, other) => other.lat - one.lat);
  return {
    type: "FeatureCollection",
    features: fromNorth.map((pin) => ({
      type: "Feature",
      properties: {
        id: pin.id,
        look: pin.look,
        picture: `${look}-${pictureName(pin)}`,
        words: pin.words,
        secondLine: pin.secondLine === undefined ? "" : `\n${pin.secondLine}`,
        hasHeart: pin.hasHeart === true,
        opacity: pin.opacity ?? 1,
      },
      geometry: { type: "Point", coordinates: [pin.lng, pin.lat] },
    })),
  };
}
