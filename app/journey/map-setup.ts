// What the simulated phone run asks the map proof screen to show. The run reads this file too, so it names
// nothing from the map library.
import type { Pin } from "../screens/map/canvas/pin-shapes";
import type { MapLook, MapView } from "../screens/map/canvas/places";

/** What is on the screen. It is kept, so the app opens the same way with no signal. */
export interface MapSetup {
  readonly start: MapView;
  /** A whole style, or the address of one. Null for our server's own, got the way the Map tab gets it. */
  readonly mapStyle: object | string | null;
  readonly pins: readonly Pin[];
  readonly look: MapLook;
  readonly textSize: number;
}

export interface MapAsk {
  /** Missing when there is nothing to do. */
  readonly number?: number;
  readonly show?: MapSetup;
  /** To show the next time the app opens, and not before. */
  readonly keep?: MapSetup;
  /** One after the other, at one steady speed each. */
  readonly moves?: readonly (MapView & { readonly ms: number })[];
}

/** What the screen tells the run, twice a second. */
export interface MapSaid {
  readonly state: string;
  /** How far our server's own style has got, when it was asked for. */
  readonly picture: "asking" | "noLetters" | "ready" | "failed" | "noSignal";
  /** The id of the last pin that was opened. */
  readonly opened: string;
  /** How big the map is, in points. */
  readonly size: { readonly width: number; readonly height: number };
  /** Words instead when the map couldn't answer. */
  readonly view?: string | (MapView & { readonly turn: number; readonly tilt: number });
}
