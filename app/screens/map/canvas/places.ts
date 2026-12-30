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
