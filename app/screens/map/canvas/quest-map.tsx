// The map itself. Only this folder imports the map library, so the rest of the app never depends on it.
import { Camera, type CameraRef, Map, type MapRef } from "@maplibre/maplibre-react-native";
import {
  Component,
  type ReactNode,
  type Ref,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { StyleSheet, View } from "react-native";

import { DrawnPins } from "./drawn-pins";
import type { MapStyle } from "./map-files";
import type { Pin } from "./pin-shapes";
import type { MapLook, MapView } from "./places";
import { SpokenPins } from "./spoken-pins";

export interface QuestMapRef {
  /** Moves at one steady speed. With no time given, it jumps. */
  readonly moveTo: (view: MapView, ms?: number) => void;
  /** Where the map is now. Zero turn is north up, and zero tilt is straight down. */
  readonly look: () => Promise<MapView & { readonly turn: number; readonly tilt: number }>;
}

interface Props {
  readonly start: MapView;
  /** A whole style, or the address of one. Its letters must be on the phone, or pins can go missing. */
  readonly mapStyle: MapStyle | string;
  readonly pins: readonly Pin[];
  /** Calls with the pin's id, from a finger or from the screen reader. */
  readonly onOpen: (id: string) => void;
  readonly look: MapLook;
  /** Multiplies the pins and their words, like text everywhere else. */
  readonly textSize: number;
  /** How much of the map's top and bottom is under something else. */
  readonly covered?: { readonly top: number; readonly bottom: number };
  readonly onStarted?: () => void;
  /** The map view broke, or its style didn't load in time. It is called once. */
  readonly onCantStart: () => void;
  readonly ref?: Ref<QuestMapRef>;
}

/** How long the map may take to show its first style. */
export const START_LIMIT_MS = 10_000;

export function QuestMap(props: Props) {
  return (
    <CatchBroken onBroken={props.onCantStart}>
      <StartingMap {...props} />
    </CatchBroken>
  );
}

const NOTHING_COVERED = { top: 0, bottom: 0 };

function StartingMap({
  start,
  mapStyle,
  pins,
  onOpen,
  look,
  textSize,
  covered = NOTHING_COVERED,
  onStarted,
  onCantStart,
  ref,
}: Props) {
  const map = useRef<MapRef>(null);
  const camera = useRef<CameraRef>(null);
  const [hasStarted, setHasStarted] = useState(false);
  /** Where the map was the last time it stood still. */
  const [view, setView] = useState(start);
  const [isMoving, setIsMoving] = useState(false);

  useEffect(() => {
    if (hasStarted) return;
    const timer = setTimeout(onCantStart, START_LIMIT_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [hasStarted, onCantStart]);

  useImperativeHandle(ref, () => ({
    moveTo: ({ lat, lng, zoom }, ms = 0) => {
      camera.current?.easeTo({ center: [lng, lat], zoom, duration: ms, easing: "linear" });
    },
    look: async () => {
      // On Android the whole app stops when the library is asked this before the map is there.
      if (!map.current || !hasStarted) throw new Error("The map hasn't started.");
      const [[lng, lat], zoom, turn, tilt] = await Promise.all([
        map.current.getCenter(),
        map.current.getZoom(),
        map.current.getBearing(),
        map.current.getPitch(),
      ]);
      return { lat, lng, zoom, turn, tilt };
    },
  }));

  return (
    <View style={StyleSheet.absoluteFill}>
      <Map
        ref={map}
        style={StyleSheet.absoluteFill}
        mapStyle={mapStyle}
        touchRotate={false}
        touchPitch={false}
        attribution={false}
        logo={false}
        compass={false}
        onDidFinishLoadingMap={() => {
          setHasStarted(true);
          onStarted?.();
        }}
        onRegionWillChange={() => {
          setIsMoving(true);
        }}
        onRegionDidChange={({ nativeEvent: { center, zoom } }) => {
          setView({ lng: center[0], lat: center[1], zoom });
          setIsMoving(false);
        }}
      >
        <Camera
          ref={camera}
          initialViewState={{ center: [start.lng, start.lat], zoom: start.zoom }}
        />
        <DrawnPins pins={pins} look={look} textSize={textSize} zoom={view.zoom} onOpen={onOpen} />
      </Map>
      {hasStarted && (
        <SpokenPins
          pins={isMoving ? [] : pins}
          textSize={textSize}
          view={view}
          covered={covered}
          onOpen={onOpen}
        />
      )}
    </View>
  );
}

class CatchBroken extends Component<
  { readonly onBroken: () => void; readonly children: ReactNode },
  { readonly isBroken: boolean }
> {
  override state = { isBroken: false };
  static getDerivedStateFromError = () => ({ isBroken: true });
  override componentDidCatch() {
    this.props.onBroken();
  }
  override render() {
    return this.state.isBroken ? null : this.props.children;
  }
}
