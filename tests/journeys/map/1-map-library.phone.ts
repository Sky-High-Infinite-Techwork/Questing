// The map library, proven before anything is built on it: 80 of our own pins on a moving map, each with
// its spoken name, and what the map does when it can't start or has no signal.
import assert from "node:assert/strict";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";

import type { MapSetup } from "../../../app/journey/map-setup.ts";
import type { PhoneJourney } from "../phone-journey.ts";
import { relayPort } from "../relay.ts";
import { waitUntil } from "../wait.ts";
import { startProofServer } from "./proof-server.ts";
import {
  type Frame,
  patches,
  readFilm,
  readFrames,
  savePicture,
  SCALE,
  tipDistances,
} from "./recording.ts";

const afton = { lat: 42.725, lng: -110.932, zoom: 13 };
/** One point of the screen at zoom 13, in degrees. The library's maps are 512 points wide at zoom 0. */
const across = 360 / (512 * 2 ** 13);
const down = across * Math.cos((afton.lat * Math.PI) / 180);

/** 8 across and 10 down, all on the screen at the start. Every fourth one is a group. */
const pins = Array.from({ length: 80 }, (_, i) => {
  const isBubble = i % 4 === 3;
  const count = isBubble ? (i + 1) / 4 : i + 1 - Math.floor((i + 1) / 4);
  return {
    name: `${isBubble ? "Group" : "Job"} ${String(count)}`,
    words: isBubble ? String(count) : `$${String(20 + count)}`,
    isBubble,
    lat: afton.lat - (Math.floor(i / 8) * 58 - 230) * down,
    lng: afton.lng + ((i % 8) * 46 - 161) * across,
  };
});

/** A style with nothing to download. The map itself draws a dot, 12 points wide, on each spot. */
function dotsStyle(
  dots: readonly { lat: number; lng: number }[],
  color: string,
): MapSetup["mapStyle"] {
  return {
    version: 8,
    sources: {
      dots: {
        type: "geojson",
        data: {
          type: "FeatureCollection",
          features: dots.map(({ lat, lng }) => ({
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
        paint: { "circle-radius": 6, "circle-color": color },
      },
    ],
  };
}

const moves = [
  { lat: afton.lat, lng: afton.lng + 200 * across, zoom: 13, ms: 1500 },
  { lat: afton.lat + 150 * down, lng: afton.lng, zoom: 13, ms: 1500 },
  { ...afton, zoom: 14.5, ms: 1500 },
  { lat: afton.lat, lng: afton.lng - 60 * across, zoom: 14.5, ms: 1500 },
  { ...afton, zoom: 12.3, ms: 1500 },
  { ...afton, ms: 1000 },
];

export const journey: PhoneJourney = async (phone) => {
  const problems: string[] = [];
  /** Every check runs, so one run says everything. */
  const check = async (what: string, run: () => Promise<unknown>) => {
    try {
      console.info(`${what}: ${JSON.stringify(await run())}`);
    } catch (error) {
      const problem = `${what}: ${error instanceof Error ? error.message : String(error)}`;
      problems.push(problem);
      console.error(`FAILED ${problem}`);
    }
  };
  const server = await startProofServer(`http://localhost:${String(relayPort)}`);
  const inProof = (name: string) => join(phone.proof, name);
  // Points across the screen of the phones in phone-journeys.yml.
  const points = phone.frameReport() === "" ? 402 : 411;
  const picture = async (name: string): Promise<Frame> => {
    phone.screenshot(inProof(`${name}.png`));
    const shown: Frame[] = [];
    await readFrames(inProof(`${name}.png`), points, (frame) => shown.push(frame));
    assert.ok(shown[0], "The picture is empty.");
    return shown[0];
  };
  const style = dotsStyle(pins, "#e60000");
  const started = () =>
    waitUntil("the map to start", 60_000, () => server.said?.state === "started");
  const openAgain = async () => {
    phone.openApp();
    await pause(15_000);
  };

  try {
    phone.relay.passTo(server.url);
    // With it on, Android ends every movement at once.
    phone.setReduceMotion(false);
    phone.openApp();

    // On an iPhone a "picture" is the same thing as a "marker".
    const isIphone = phone.frameReport() === "";
    const others = isIphone ? [] : (["picture"] as const);
    for (const kind of ["none", "marker", ...others, "drawn"] as const) {
      await check(`moving, ${kind}`, async () => {
        const pinsAndKind = kind === "none" ? { pins: [] } : { pins, kind };
        await server.show({ start: afton, mapStyle: style, ...pinsAndKind });
        await started();
        await pause(3000);
        const stillBefore = tipDistances(await picture(`still-${kind}`));
        phone.frameReport();
        const stop = await phone.film(inProof(`moves-${kind}.mp4`));
        await server.move(moves);
        const report = phone.frameReport();
        await stop();
        const film = await readFilm(inProof(`moves-${kind}.mp4`), points);
        for (const [number, line] of film.bad.slice(0, 3).entries())
          savePicture(
            inProof(`moves-${kind}.mp4`),
            Number.parseFloat(line) - 0.005,
            inProof(`bad-${kind}-${String(number)}.png`),
          );
        const frames = /Total frames rendered: \d+/.exec(report)?.[0];
        const slowest = /90th percentile: \d+ms/.exec(report)?.[0];
        const still = tipDistances(await picture(`after-${kind}`));
        return {
          ...film,
          frames,
          slowest,
          stillBefore: [stillBefore.length, Math.max(0, ...stillBefore)],
          still: [still.length, Math.max(0, ...still)],
        };
      });
      if (kind !== "marker" && kind !== "drawn") continue;
      await check(`spoken names and taps, ${kind}`, async () => {
        await phone.taps("map/pins.yaml");
        await pause(1500);
        return server.said;
      });
    }

    for (const canTurn of [false, true]) {
      await check(`two fingers, ${canTurn ? "allowed to turn" : "as in the app"}`, async () => {
        await server.show({ start: afton, mapStyle: style, pins: [], canTurn });
        await started();
        const from = Date.now();
        phone.twoFingers();
        const seconds = (Date.now() - from) / 1000;
        const { heard } = server;
        await waitUntil("the app to speak again", 30_000, () => server.heard > heard + 2);
        await picture(`two-fingers-${String(canTurn)}`);
        return { seconds, view: server.said?.view };
      });
    }

    await check("the middle of the map", async () => {
      const spot = { lat: 42.7312, lng: -110.9411 };
      await server.show({ start: afton, mapStyle: dotsStyle([spot], "#009600"), pins: [] });
      await started();
      await server.move([{ ...spot, zoom: 16, ms: 1000 }]);
      const view = server.said?.view;
      assert.ok(typeof view === "object", `The map said ${JSON.stringify(view)}`);
      const meters = Math.hypot(
        (view.lat - spot.lat) * 111_320,
        (view.lng - spot.lng) * 111_320 * Math.cos((spot.lat * Math.PI) / 180),
      );
      const frame = await picture("middle");
      const [dot] = patches(frame, "middle").sort((one, other) => other.size - one.size);
      assert.ok(dot, "The dot isn't on the screen.");
      const pointsOff = [(dot.x - frame.width / 2) / SCALE, (dot.y - frame.height / 2) / SCALE];
      return { view, meters, pointsOff };
    });

    await check("a start that fails", async () => {
      const mapStyle = `http://localhost:${String(relayPort)}/journey/no-such-style.json`;
      await server.show({ start: afton, mapStyle, pins });
      const from = Date.now();
      await waitUntil("can't start", 30_000, () => server.said?.state === "can't start");
      return { seconds: (Date.now() - from) / 1000 };
    });

    const orangeIn = (frame: Frame) =>
      patches(frame, "tile").reduce((sum, { size }) => sum + size, 0) /
      (frame.width * frame.height);
    await check("no signal, with map pictures seen before", async () => {
      await server.show({ start: afton, mapStyle: server.styleUrl, pins: [] });
      await started();
      await pause(5000);
      const before = orangeIn(await picture("signal"));
      const asked = server.tiles.length;
      phone.closeApp();
      await phone.cutSignal();
      server.appClosed();
      await openAgain();
      const after = orangeIn(await picture("no-signal"));
      phone.closeApp();
      await phone.bringSignalBack();
      return { asked, before, after, askedLater: server.tiles.length - asked };
    });

    await check("no signal, plain style", async () => {
      phone.openApp();
      await server.show({ start: afton, mapStyle: style, pins, kind: "drawn" });
      await started();
      phone.closeApp();
      await phone.cutSignal();
      server.appClosed();
      await openAgain();
      const frame = await picture("no-signal-plain");
      const tips = tipDistances(frame);
      return { dots: patches(frame, "dot").length, tips: tips.length, far: Math.max(...tips) };
    });
    assert.deepEqual(problems, []);
  } finally {
    await phone.bringSignalBack();
    phone.setReduceMotion(true);
    server.stop();
  }
};
