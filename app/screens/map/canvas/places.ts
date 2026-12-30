// The words the rest of the app uses to talk to the map.
import type { StyleSpecification } from "@maplibre/maplibre-react-native";

export type MapStyle = StyleSpecification;

export interface MapSpot {
  readonly lat: number;
  readonly lng: number;
}

export interface MapView extends MapSpot {
  readonly zoom: number;
}

/** Where a spot is on the screen, in points, for a map with north up that isn't tilted. */
export function onScreen(
  spot: MapSpot,
  view: MapView,
  size: { readonly width: number; readonly height: number },
): { x: number; y: number } {
  // The library's whole world is 512 points wide at zoom 0.
  const world = 512 * 2 ** view.zoom;
  const down = ({ lat }: MapSpot) =>
    0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI);
  return {
    x: size.width / 2 + ((spot.lng - view.lng) / 360) * world,
    y: size.height / 2 + (down(spot) - down(view)) * world,
  };
}
