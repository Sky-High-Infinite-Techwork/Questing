// The made-up pins the map proof shows, and where each one is on the phone's screen.
import { type Pin, pinBoxes, type PinLook } from "../../../app/screens/map/canvas/pin-shapes.ts";
import { type MapSpot, type MapView, onScreen } from "../../../app/screens/map/canvas/places.ts";
import { DOT } from "./recording.ts";

export const afton = { lat: 42.725, lng: -110.932, zoom: 13 };
/** One point of the screen at zoom 13, in degrees. The library's whole world is 512 points wide at zoom 0. */
export const across = 360 / (512 * 2 ** 13);
export const down = across * Math.cos((afton.lat * Math.PI) / 180);

/** The place on the map that is this many points right of the screen's middle and below it, at the start. */
export const spotAt = (right: number, below: number): MapSpot => ({
  lat: afton.lat - below * down,
  lng: afton.lng + right * across,
});

/**
 * 8 across and 10 down, all on the screen at the start. Every tenth one is a bubble. All the others are "live",
 * because that look has one strong color, which is easy to find in a film.
 */
export const eighty: readonly Pin[] = Array.from({ length: 80 }, (_, i) => {
  const isBubble = i % 10 === 9;
  const count = isBubble ? (i + 1) / 10 : i + 1 - Math.floor((i + 1) / 10);
  const name = `${isBubble ? "Group" : "Job"} ${String(count)}`;
  return {
    id: name,
    spoken: name,
    words: isBubble ? String(count) : `$${String(20 + count)}`,
    look: isBubble ? "bubble" : "live",
    ...spotAt((i % 8) * 46 - 161, Math.floor(i / 8) * 58 - 230),
  };
});

/** The same 80 as a real map has them: one picked, one live, and the rest ordinary. */
export const eightyAsReal: readonly Pin[] = eighty.map((pin) => {
  const looks: Readonly<Record<string, PinLook>> = { "Job 30": "picked", "Job 50": "live" };
  return pin.look === "bubble" ? pin : { ...pin, look: looks[pin.id] ?? "ordinary" };
});

const label = (words: string, look: PinLook, more: Partial<Pin> = {}): Pin => {
  const id = `${words} ${more.secondLine ?? ""}${more.opacity ? "faded" : ""}`.trim();
  // Maestro would read a dollar sign as the end of the words.
  return { id: id.replace("$", ""), spoken: id, words, look, lat: 0, lng: 0, ...more };
};

/** Every label a pin can have, a group of 500, one with a second line and one that is see-through. */
export const labels: readonly Pin[] = [
  label("$45", "ordinary"),
  label("$20/hr", "ordinary"),
  label("Help", "help", { hasHeart: true }),
  label("500", "bubble"),
  label("Booked", "booked"),
  label("Helping", "booked", { hasHeart: true }),
  label("On the way", "live"),
  label("Working now", "live"),
  label("Applied", "ordinary"),
  label("Offer sent", "ordinary"),
  label("Claimed", "picked"),
  label("$45", "ordinary", { secondLine: "2 days" }),
  label("$45", "ordinary", { opacity: 0.5 }),
];

/** The labels one under the other, as many to a screen as fit without touching. */
export function screensOfLabels(screenHeight: number, textSize: number): Pin[][] {
  const apart = 52 * textSize;
  const first = 90 + 42 * textSize;
  const each = Math.floor((screenHeight - 24 - first) / apart) + 1;
  return Array.from({ length: Math.ceil(labels.length / each) }, (_, screen) =>
    labels
      .slice(screen * each, (screen + 1) * each)
      .map((pin, row) => ({ ...pin, ...spotAt(0, first + row * apart - screenHeight / 2) })),
  );
}

/** The spoken names of the pins on the screen, from top to bottom and then from left to right. */
export const namesInOrder = (
  pins: readonly Pin[],
  view: MapView,
  size: { readonly width: number; readonly height: number },
  barHeight: number,
) =>
  pinBoxes(pins, 1, (pin) => onScreen(pin, view, size), {
    ...{ width: size.width, top: barHeight, bottom: size.height },
  })
    .map(({ pin }) => pin)
    .sort((one, other) => other.lat - one.lat || one.lng - other.lng)
    .map(({ spoken }) => spoken);

/** A style with nothing to download. The map itself draws a dot, 12 points wide, on each spot. */
export const dotsStyle = (spots: readonly MapSpot[]) => ({
  version: 8,
  sources: {
    dots: {
      type: "geojson",
      data: {
        type: "FeatureCollection",
        features: spots.map(({ lat, lng }) => ({
          type: "Feature",
          properties: {},
          geometry: { type: "Point", coordinates: [lng, lat] },
        })),
      },
    },
  },
  layers: [
    { id: "back", type: "background", paint: { "background-color": "#d0dce8" } },
    {
      id: "dots",
      type: "circle",
      source: "dots",
      paint: { "circle-radius": DOT, "circle-color": "#e60000" },
    },
  ],
});
