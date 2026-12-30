// What the simulated phone run asks the map proof screen to show.
import type { MapSpot, MapStyle, MapView } from "../screens/map/canvas/places";

export interface ProofPin extends MapSpot {
  readonly name: string;
  readonly words: string;
  readonly isBubble: boolean;
}

/** What is on the screen. It is kept, so the app opens the same way with no signal. */
export interface MapSetup {
  readonly start: MapView;
  readonly mapStyle: MapStyle | string;
  readonly pins: readonly ProofPin[];
  readonly canTurn?: boolean;
  /** Our own views, still pictures of them, or pins the map draws. */
  readonly kind?: "marker" | "picture" | "drawn";
}
