// Only for the simulated phone run. It shows the map library with made-up pins, does the moves the run
// asks for, and tells the run what the map says about itself. See tests/journeys/map/.
import Constants from "expo-constants";
import { Directory, File, Paths } from "expo-file-system";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

import { DrawnPins, SpokenPins } from "../screens/map/canvas/drawn-pins";
import type { MapView } from "../screens/map/canvas/places";
import { OnMap, QuestMap, type QuestMapRef } from "../screens/map/canvas/quest-map";
import type { MapSetup, ProofPin } from "./map-setup";

const { serverUrl } = Constants.expoConfig?.extra as { serverUrl: string };

interface Ask {
  /** Missing when there is nothing to do. */
  readonly number?: number;
  readonly show?: MapSetup;
  /** One after the other, at one steady speed each. */
  readonly moves?: readonly (MapView & { readonly ms: number })[];
}

const launch = String(Date.now());
const kept = new File(Paths.document, "journey-map.json");
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const letters = new Directory(Paths.document, "map-letters", "Letters");
const icons = {
  job: require("./pin-job.png") as number,
  group: require("./pin-group.png") as number,
};

/** The pins' letters are a file on the phone, so they never wait for a signal. */
async function keepLetters() {
  const file = new File(letters, "0-255.pbf");
  if (file.exists) return;
  letters.create({ intermediates: true, idempotent: true });
  const answer = await fetch(`${serverUrl}/journey/map-letters.pbf`);
  await file.write(new Uint8Array(await answer.arrayBuffer()));
}

function withLetters({ mapStyle, kind }: MapSetup): MapSetup["mapStyle"] {
  if (kind !== "drawn" || typeof mapStyle === "string") return mapStyle;
  return { ...mapStyle, glyphs: `${letters.parentDirectory.uri}{fontstack}/{range}.pbf` };
}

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

export function MapProof() {
  const [setup, setSetup] = useState(keptMapSetup);
  const [isMoving, setIsMoving] = useState(false);
  const [opened, setOpened] = useState("nothing");
  const [state, setState] = useState("starting");
  const [rest, setRest] = useState<MapView>();
  const map = useRef<QuestMapRef>(null);
  const said = useRef({ state, opened });
  useEffect(() => {
    said.current = { state, opened };
  }, [state, opened]);

  useEffect(() => {
    let isOver = false;
    let done = 0;
    const doIt = async ({ show, moves }: Ask) => {
      if (show) {
        if (show.kind === "drawn") await keepLetters();
        kept.writeSync(JSON.stringify(show));
        setState("starting");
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
          const ask = (await answer.json()) as Ask;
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

  const open = useCallback((name: string) => {
    setOpened(name);
  }, []);
  const drawn = setup?.kind === "drawn" ? setup.pins.map(toDrawn) : [];
  const words = `Map ${state}. Opened ${opened}.`;
  return (
    <View style={styles.screen}>
      {setup && state !== "can't start" && (
        <QuestMap
          key={JSON.stringify([setup.mapStyle, setup.pins.length, setup.canTurn, setup.kind])}
          ref={map}
          start={setup.start}
          mapStyle={withLetters(setup)}
          onRest={setRest}
          canTurn={setup.canTurn === true}
          onStarted={() => {
            setState("started");
          }}
          onCantStart={() => {
            setState("can't start");
          }}
        >
          {setup.kind === "drawn" ? (
            <DrawnPins
              pins={drawn}
              icons={icons}
              onOpen={(name) => {
                open(`${name} by the map`);
              }}
            />
          ) : (
            setup.pins.map((pin) => (
              <Pin key={pin.name} pin={pin} asPicture={setup.kind === "picture"} onOpen={open} />
            ))
          )}
        </QuestMap>
      )}
      {rest && (
        <SpokenPins
          pins={drawn}
          view={rest}
          onOpen={(name) => {
            open(`${name} by its name`);
          }}
        />
      )}
      <View style={[styles.bar, isMoving && styles.moving]}>
        {/* It turns during both runs, with pins and with none, so the phone always has frames to count. */}
        {isMoving ? <ActivityIndicator color="white" /> : <Text>{words}</Text>}
      </View>
    </View>
  );
}

const toDrawn = ({ isBubble, ...pin }: ProofPin) => ({ ...pin, icon: isBubble ? "group" : "job" });

const Pin = memo(function Pin({
  pin,
  asPicture,
  onOpen,
}: {
  readonly pin: ProofPin;
  readonly asPicture: boolean;
  readonly onOpen: (name: string) => void;
}) {
  return (
    <OnMap
      id={pin.name}
      asPicture={asPicture}
      spot={pin}
      onPress={() => {
        onOpen(`${pin.name} by the map`);
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={pin.name}
        onPress={() => {
          onOpen(`${pin.name} by the view`);
        }}
        style={styles.pin}
      >
        <View style={[styles.body, pin.isBubble && styles.bubble]}>
          <Text style={styles.words} allowFontScaling={false}>
            {pin.words}
          </Text>
        </View>
        <View style={styles.stem} />
        <View style={styles.tip} />
      </Pressable>
    </OnMap>
  );
});

// The run looks for these exact colors in its recording. See tests/journeys/map/recording.ts.
const TIP = 4;
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#ffffff" },
  bar: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    height: 80,
    paddingTop: 55,
    alignItems: "center",
    backgroundColor: "#ffffff",
  },
  moving: { backgroundColor: "#ff00ff" },
  // The very tip's middle is on the spot, so half of it hangs below the pin's own box.
  pin: { alignItems: "center", marginBottom: -TIP / 2 },
  body: {
    minWidth: 38,
    height: 26,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#c8ffc8",
    boxShadow: "0 1px 3px rgba(0, 0, 0, 0.3)",
  },
  bubble: { backgroundColor: "#ffffb4" },
  words: { fontSize: 13, fontWeight: "700", color: "#000000" },
  stem: { width: 2, height: 10, backgroundColor: "#000000" },
  tip: { width: TIP, height: TIP, borderRadius: TIP / 2, backgroundColor: "#0000e6" },
});
