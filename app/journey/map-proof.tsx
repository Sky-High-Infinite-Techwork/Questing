// Only for the simulated phone run. It shows the real map with made-up pins, does the moves the run asks
// for, and tells the run what the map says about itself. See tests/journeys/map-and-search/.
import Constants from "expo-constants";
import { File, Paths } from "expo-file-system";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";

import { type MapStyle, prepareMapFiles, withOwnFiles } from "../screens/map/canvas/map-files";
import { QuestMap, type QuestMapRef } from "../screens/map/canvas/quest-map";
import { useMapPicture } from "../screens/map/canvas/use-map-picture";
import type { MapAsk, MapSaid, MapSetup } from "./map-setup";

const { serverUrl } = Constants.expoConfig?.extra as { serverUrl: string };

const launch = String(Date.now());
const kept = new File(Paths.document, "journey-map.json");
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function keptMapSetup(): MapSetup | null {
  return kept.exists ? (JSON.parse(kept.textSync()) as MapSetup) : null;
}

/** Asks the run once if this opening of the app is for the map. Our server has no such address. */
export async function askForMap(): Promise<boolean> {
  try {
    return (await fetch(`${serverUrl}/journey/map/${launch}/0/hello`)).ok;
  } catch {
    return false;
  }
}

/** A map starts again only for another style or start, so pins and looks also change on an open map. */
const keyOf = (setup: MapSetup | null) => JSON.stringify([setup?.mapStyle, setup?.start]);

export function MapProof() {
  const [setup, setSetup] = useState(keptMapSetup);
  const [folder, setFolder] = useState<string>();
  const [isMoving, setIsMoving] = useState(false);
  const [opened, setOpened] = useState("nothing");
  const [mapState, setState] = useState("starting");
  const [problem, setProblem] = useState<string>();
  const state = problem ?? mapState;
  const map = useRef<QuestMapRef>(null);
  const shownKey = useRef(keyOf(setup));
  const look = setup?.look ?? "light";
  const ours = useMapPicture(serverUrl, look, state === "started" && setup?.mapStyle === null);
  const { load, status: picture } = ours;
  // Each time the run asks for it again, a picture that failed is asked for again too.
  useEffect(() => void load(), [load, setup]);
  const said = useRef<Omit<MapSaid, "view">>({
    ...{ state, picture, opened },
    size: { width: 0, height: 0 },
  });
  useEffect(() => {
    said.current = { ...said.current, state, picture, opened };
  }, [state, picture, opened]);

  useEffect(() => {
    prepareMapFiles().then(setFolder, (error: unknown) => {
      setProblem(`without its files: ${String(error)}`);
    });
  }, []);

  useEffect(() => {
    let isOver = false;
    let done = 0;
    const doIt = async ({ show, keep, moves }: MapAsk) => {
      const next = show ?? keep;
      if (next) kept.writeSync(JSON.stringify(next));
      if (show) {
        if (keyOf(show) !== shownKey.current) setState("starting");
        shownKey.current = keyOf(show);
        setOpened("nothing");
        setSetup(show);
      }
      if (moves) {
        setIsMoving(true);
        await pause(500);
        for (const { ms, ...view } of moves) {
          map.current?.moveTo(view, ms);
          await pause(ms);
        }
        setIsMoving(false);
        await pause(500);
      }
    };
    const follow = async () => {
      while (!isOver) {
        const view = await map.current?.look().catch((error: unknown) => String(error));
        const words = encodeURIComponent(JSON.stringify({ ...said.current, view }));
        try {
          const path = `${launch}/${String(done)}/${words}`;
          const answer = await fetch(`${serverUrl}/journey/map/${path}`);
          const ask = (await answer.json()) as MapAsk;
          await doIt(ask);
          done = ask.number ?? done;
        } catch {
          // No signal, so it asks again.
        }
        await pause(500);
      }
    };
    void follow();
    return () => {
      isOver = true;
    };
  }, []);

  const styleOf = ({ mapStyle }: MapSetup) => {
    if (mapStyle === null) return ours.mapStyle;
    if (typeof mapStyle === "string") return mapStyle;
    return folder === undefined ? null : withOwnFiles(mapStyle as MapStyle, folder);
  };
  const mapStyle = setup && styleOf(setup);

  const onStarted = useCallback(() => {
    setState("started");
  }, []);
  const onCantStart = useCallback(() => {
    setState("can't start");
  }, []);

  return (
    <View
      style={styles.screen}
      onLayout={({ nativeEvent: { layout } }) => {
        const { width, height } = layout;
        said.current = { ...said.current, size: { width, height } };
      }}
    >
      {setup && mapStyle && state !== "can't start" && (
        <QuestMap
          key={keyOf(setup)}
          ref={map}
          start={setup.start}
          mapStyle={mapStyle}
          pins={setup.pins}
          look={setup.look}
          textSize={setup.textSize}
          covered={{ top: BAR, bottom: 0 }}
          onOpen={setOpened}
          onStarted={onStarted}
          onCantStart={onCantStart}
        />
      )}
      <View style={[styles.bar, isMoving && styles.moving]}>
        {/* It turns in every run, with pins and with none, so the phone always has frames to count. */}
        {isMoving ? (
          <ActivityIndicator color="white" />
        ) : (
          <Text allowFontScaling={false}>{`Map ${state}. Opened ${opened}.`}</Text>
        )}
      </View>
    </View>
  );
}

// The run looks for these exact colors in its recording. See tests/journeys/map-and-search/recording.ts.
const BAR = 80;
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#ffffff" },
  bar: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    height: BAR,
    paddingTop: 55,
    alignItems: "center",
    backgroundColor: "#ffffff",
  },
  moving: { backgroundColor: "#ff00ff" },
});
