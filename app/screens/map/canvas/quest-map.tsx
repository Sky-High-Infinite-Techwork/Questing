// The map itself. Only this folder imports the map library, so the rest of the app never depends on it.
import {
  Camera,
  type CameraRef,
  Map,
  type MapRef,
  Marker,
  ViewAnnotation,
} from "@maplibre/maplibre-react-native";
import {
  Component,
  type ReactElement,
  type ReactNode,
  type Ref,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { StyleSheet } from "react-native";

import type { MapSpot, MapStyle, MapView } from "./places";

export interface QuestMapRef {
  /** Moves at one steady speed. With no time given, it jumps. */
  readonly moveTo: (view: MapView, ms?: number) => void;
  /** Where the map is now. Zero turn is north up, and zero tilt is straight down. */
  readonly look: () => Promise<MapView & { readonly turn: number; readonly tilt: number }>;
}

interface Props {
  readonly start: MapView;
  /** A whole style, or the address of one. */
  readonly mapStyle: MapStyle | string;
  readonly onStarted?: () => void;
  /** The map view broke, or its style didn't load in time. It is called once. */
  readonly onCantStart: () => void;
  /** TRIAL ONLY: lets fingers turn and tilt the map, to show that the run's fingers can. */
  readonly canTurn?: boolean;
  /** Where the map is each time it comes to rest, and nothing while it moves. */
  readonly onRest?: (view: MapView | undefined) => void;
  readonly children?: ReactNode;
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

function StartingMap({
  start,
  mapStyle,
  onStarted,
  onCantStart,
  canTurn = false,
  onRest,
  children,
  ref,
}: Props) {
  const map = useRef<MapRef>(null);
  const camera = useRef<CameraRef>(null);
  const [hasStarted, setHasStarted] = useState(false);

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
    <Map
      ref={map}
      style={StyleSheet.absoluteFill}
      mapStyle={mapStyle}
      touchRotate={canTurn}
      touchPitch={canTurn}
      attribution={false}
      logo={false}
      compass={false}
      onDidFinishLoadingMap={() => {
        setHasStarted(true);
        onStarted?.();
      }}
      onRegionWillChange={() => onRest?.(undefined)}
      onRegionDidChange={({ nativeEvent: { center, zoom } }) =>
        onRest?.({ lng: center[0], lat: center[1], zoom })
      }
    >
      <Camera
        ref={camera}
        initialViewState={{ center: [start.lng, start.lat], zoom: start.zoom }}
      />
      {children}
    </Map>
  );
}

/** Puts one of the app's own views on the map. The middle of its bottom edge stays on the spot. */
export function OnMap({
  id,
  spot,
  onPress,
  asPicture = false,
  children,
}: {
  /** TRIAL ONLY: the library's other way, which draws a still picture of the view on Android. */
  readonly asPicture?: boolean;
  readonly id: string;
  readonly spot: MapSpot;
  readonly onPress?: () => void;
  readonly children: ReactElement;
}) {
  const Kind = asPicture ? ViewAnnotation : Marker;
  return (
    <Kind id={id} lngLat={[spot.lng, spot.lat]} anchor="bottom" {...(onPress && { onPress })}>
      {children}
    </Kind>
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
