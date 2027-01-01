// The map library, proven before anything is built on it: our own pins on a moving map, their words, their
// spoken names, what a finger opens, and what the map does when it can't start or its letters can't load.
import assert from "node:assert/strict";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";

import type { MapSetup } from "../../../app/journey/map-setup.ts";
import { HEART, type Pin, wordsWidth } from "../../../app/screens/map/canvas/pin-shapes.ts";
import { type MapLook, onScreen } from "../../../app/screens/map/canvas/places.ts";
import type { PhoneJourney } from "../phone-journey.ts";
import { relayPort } from "../relay.ts";
import { waitUntil } from "../wait.ts";
import {
  across,
  afton,
  dotsStyle,
  down,
  eighty,
  eightyAsReal,
  namesInOrder,
  screensOfLabels,
  spotAt,
} from "./pins.ts";
import { startProofServer } from "./proof-server.ts";
import {
  DOT,
  type Frame,
  patches,
  readFilm,
  readPicture,
  savePicture,
  SCALE,
  tipDistances,
  wordsOn,
} from "./recording.ts";

const looks = ["light", "dark"] as const;
/** The smallest and the largest text an iPhone can have, with the app's own larger text in the second. */
const textSizes = { small: 0.823, usual: 1, large: 3.571 };
/** The bar at the top of the proof screen, in points. */
const BAR = 80;

/** Never so far out that one row of pins covers the dots of the next. */
const moves = [
  { lat: afton.lat, lng: afton.lng + 200 * across, zoom: 13, ms: 1500 },
  { lat: afton.lat + 150 * down, lng: afton.lng, zoom: 13, ms: 1500 },
  { ...afton, zoom: 14.5, ms: 1500 },
  { lat: afton.lat, lng: afton.lng - 60 * across, zoom: 14.5, ms: 1500 },
  { ...afton, zoom: 12.75, ms: 1500 },
  { ...afton, ms: 1000 },
];

const middleOf = (numbers: readonly number[]) =>
  [...numbers].sort((one, other) => one - other)[Math.floor(numbers.length / 2)] ?? NaN;

export const journey: PhoneJourney = async (phone) => {
  const problems: string[] = [];
  /** Every check runs, so one run says everything. */
  const check = async (what: string, run: () => Promise<unknown>) => {
    const from = Date.now();
    const took = () => `(${String(Math.round((Date.now() - from) / 1000))} s)`;
    try {
      const found = await run();
      console.info(`ok ${what} ${took()}: ${JSON.stringify(found)}`);
    } catch (error) {
      const problem = `${what}: ${error instanceof Error ? error.message : String(error)}`;
      problems.push(problem);
      console.error(`FAILED ${took()} ${problem}`);
    }
  };
  const server = await startProofServer(phone.world.serverUrl);
  const isIphone = phone.frameReport() === "";
  const inProof = (name: string) => join(phone.proof, name);
  let size = { width: 0, height: 0 };
  const picture = (name: string) => {
    phone.screenshot(inProof(`${name}.png`));
    return readPicture(inProof(`${name}.png`), size.width);
  };
  const style = dotsStyle(eighty);
  const plain = dotsStyle([]);
  const show = async (setup: Partial<MapSetup>) => {
    await server.show({
      ...{ start: afton, mapStyle: plain, pins: [], look: "light", textSize: 1 },
      ...setup,
    });
    await waitUntil("the map to start or fail", 60_000, () => server.said?.state !== "starting");
    assert.equal(server.said?.state, "started");
    size = server.said.size;
    await pause(1500);
  };

  /** Each pin's words must be whole, and at least 3 points inside its shape. */
  const checkWords = (frame: Frame, pins: readonly Pin[], textSize: number) => {
    const seen = pins.map((pin) => ({
      pin,
      words: wordsOn(frame, pin, onScreen(pin, afton, size), textSize),
    }));
    const wrong = seen.filter(({ pin, words }) => {
      if (!words || Math.min(...words.sides, ...words.ends) < 3) return true;
      // The widths in pin-shapes.ts are for a 13 point word, and a second line has its own.
      if (pin.secondLine !== undefined) return words.ends[0] + words.ends[1] > 14;
      const expected =
        (wordsWidth(pin.words) * (pin.look === "bubble" ? 15 : 13)) / 13 +
        (pin.hasHeart ? HEART : 0);
      return words.width < expected * 0.82 || words.width > expected * 1.1;
    });
    assert.deepEqual(
      wrong.map(({ pin, words }) => [pin.id, words]),
      [],
    );
    return seen.length;
  };

  /** Taps this far right of a pin's spot and below it, and waits until the pin it should open has. */
  const tap = async (at: Pin, right: number, below: number, opens: string) => {
    const spot = onScreen(at, afton, size);
    const unit = isIphone ? 1 : (await picture("before-tap")).pixelsPerPoint;
    await phone.taps("map-and-search/tap-at.yaml", {
      X: String(Math.round((spot.x + right) * unit)),
      Y: String(Math.round((spot.y + below) * unit)),
      NAME: opens,
    });
  };

  try {
    phone.relay.passTo(server.url);
    // With it on, Android ends every movement at once.
    phone.setReduceMotion(false);
    phone.openApp();

    // The first moves after the app opens are slower, whatever the map shows, so they don't count.
    await check("the moves once, to warm the phone up", async () => {
      await show({ mapStyle: style, pins: eighty });
      await server.move(moves);
    });
    const runs = { none: [] as Moving[], pins: [] as Moving[] };
    for (const number of [1, 2, 3])
      for (const kind of ["none", "pins"] as const)
        await check(`moving, ${kind}, run ${String(number)}`, async () => {
          const name = `moves-${kind}-${String(number)}`;
          const file = inProof(`${name}.mp4`);
          await show({ mapStyle: style, pins: kind === "none" ? [] : eighty });
          await pause(1500);
          phone.frameReport();
          const stop = await phone.film(file);
          await server.move(moves);
          const report = phone.frameReport();
          await stop();
          const film = await readFilm(file, size.width);
          const [bad] = film.bad;
          if (bad) savePicture(file, Number.parseFloat(bad), inProof(`${name}-off.png`));
          const slowestTenth = Number(/90th percentile: (\d+)ms/.exec(report)?.[1] ?? NaN);
          const run = { ...film, slowestTenth };
          runs[kind].push(run);
          if (kind === "none") return run;
          const still = tipDistances(await picture(name));
          assert.equal(still.length, 72, `${String(still.length)} dots show, not 72.`);
          assert.ok(
            Math.max(...still) <= DOT,
            `A still tip is off its dot: ${JSON.stringify(still)}`,
          );
          assert.equal(film.tipsOff, 0, JSON.stringify(run));
          return { ...run, still: Math.max(...still) };
        });
    await check("the three runs with pins against the three with none", () => {
      const middles = (kind: keyof typeof runs) => ({
        pictures: middleOf(runs[kind].map(({ pictures }) => pictures)),
        longestStop: middleOf(runs[kind].map(({ longestStop }) => longestStop)),
        slowestTenth: middleOf(runs[kind].map(({ slowestTenth }) => slowestTenth)),
      });
      const [withPins, withNone] = [middles("pins"), middles("none")];
      const tips = runs.pins.reduce((sum, run) => sum + run.tips, 0);
      const found = JSON.stringify({ withPins, withNone, tips });
      assert.ok(runs.pins.length === 3 && runs.none.length === 3, "A run is missing.");
      assert.ok(tips > 500, `Too few tips were seen: ${found}`);
      // With fewer, the machine was too slow for the films to say anything.
      assert.ok(withNone.pictures >= 10, `Too few pictures, even with no pins: ${found}`);
      // Pins that draw too slowly leave far fewer pictures: 3 against 28 to 30, when we had that fault.
      assert.ok(withPins.pictures >= withNone.pictures / 3, `The pins slow the map: ${found}`);
      if (isIphone) assert.ok(withPins.longestStop <= 250, found);
      // The simulated Android draws without a graphics chip, and an empty map stops there for 0.4 to 1.3
      // seconds, more on a busy machine. So its stop is only shown. Smoothness there is for a real phone.
      else assert.ok(withPins.slowestTenth <= withNone.slowestTenth + 8, found);
      return Promise.resolve({ withPins, withNone, tips });
    });

    for (const look of looks)
      for (const [name, textSize] of Object.entries(textSizes))
        for (const [number, pins] of screensOfLabels(size.height, textSize).entries())
          await check(`words, ${look}, ${name}, screen ${String(number + 1)}`, async () => {
            await show({ pins, look, textSize });
            const frame = await picture(`words-${look}-${name}-${String(number + 1)}`);
            return checkWords(frame, pins, textSize);
          });

    for (const look of looks) await checkOnTop(look);

    await check("taps beside a pin's point", async () => {
      const alone = pinAt("Alone", -100, -100);
      const [left, right] = [pinAt("Left", -28.5, 80), pinAt("Right", 28.5, 80)];
      await show({ pins: [alone, left, right] });
      await tap(alone, 0, -42, "Alone");
      await tap(left, 20, -22, "Left");
      await tap(alone, 20, -22, "Alone");
      await tap(right, -20, -22, "Right");
      await tap(alone, -20, -22, "Alone");
      // And one that must open nothing, or the others would prove little.
      await tap(left, 0, 42, "Alone");
      await pause(1500);
      assert.equal(server.said?.opened, "Alone", "A tap on the empty map opened a pin.");
    });

    const gone = [pinAt("Far away", 900, 0), pinAt("Half gone", -size.width / 2 - 6, 0)];
    await check("spoken names", async () => {
      const pins = [...eightyAsReal, ...gone];
      await show({ pins });
      const words = await phone.wordsOnScreen();
      const names = words.filter((word) => pins.some(({ spoken }) => spoken === word));
      assert.deepEqual(names, namesInOrder(pins, afton, size, BAR));
      assert.equal(names.length, 80);
      await phone.taps("map-and-search/open-by-name.yaml", { NAME: "Job 27" });
      await phone.taps("map-and-search/open-by-name.yaml", { NAME: "Group 5" });
      return names.slice(0, 12);
    });
    await check("no spoken names while the map moves", async () => {
      const moving = server.move([{ ...afton, zoom: 13.5, ms: 20_000 }]);
      await pause(4000);
      const words = await phone.wordsOnScreen();
      const isStillMoving = !words.some((word) => word.startsWith("Map "));
      await moving;
      assert.ok(isStillMoving, "The map had stopped before the phone was read.");
      assert.deepEqual(
        words.filter((word) => /^(Job|Group) /.test(word)),
        [],
      );
    });

    await check("two fingers", async () => {
      await show({ pins: eightyAsReal, mapStyle: style });
      phone.twoFingers();
      await server.hearAgain();
      const view = server.said?.view;
      await picture("two-fingers");
      assert.ok(typeof view === "object" && view.zoom > 13.3, JSON.stringify(view));
      assert.ok(Math.abs(view.turn) < 0.01 && Math.abs(view.tilt) < 0.01, JSON.stringify(view));
      return view;
    });

    await check("the middle of the map", async () => {
      const spot = { lat: 42.7312, lng: -110.9411 };
      await show({ mapStyle: dotsStyle([spot]) });
      await server.move([{ ...spot, zoom: 16, ms: 1000 }]);
      const view = server.said?.view;
      assert.ok(typeof view === "object", `The map said ${JSON.stringify(view)}`);
      const frame = await picture("middle");
      const [dot] = patches(frame, "dot").sort((one, other) => other.size - one.size);
      assert.ok(dot, "The dot isn't on the screen.");
      // Where the map says its middle is, against where the dot really shows.
      const said = onScreen(spot, view, size);
      const metersPerPoint = (40_075_016 * Math.cos((spot.lat * Math.PI) / 180)) / (512 * 2 ** 16);
      const meters = Math.hypot(said.x - dot.x / SCALE, said.y - dot.y / SCALE) * metersPerPoint;
      assert.ok(meters <= 10, `It is ${String(meters)} meters off.`);
      return { view, meters };
    });

    await check("a start that fails", async () => {
      const mapStyle = `http://localhost:${String(relayPort)}/journey/no-such-style.json`;
      await server.show({ start: afton, mapStyle, pins: eighty, look: "light", textSize: 1 });
      const from = Date.now();
      await waitUntil("can't start", 30_000, () => server.said?.state === "can't start");
      return { seconds: (Date.now() - from) / 1000 };
    });

    const ownStyle = async (look: MapLook) =>
      (await (await fetch(`${phone.world.serverUrl}/map/styles/${look}.json`)).json()) as object;
    const [some = []] = screensOfLabels(size.height, 1);
    const [job, group] = [some[0], some.find(({ look }) => look === "bubble")];
    assert.ok(job && group);
    // A street's name shows through the see-through pin, so only the plain style can say where its words are.
    const solid = some.filter(({ opacity }) => opacity === undefined);
    const isForPins = (url: string) => /\/(fonts|sprites)\//.test(url);
    await check("our style, with letters and icons refused", async () => {
      server.refuses = /\/map\/(fonts|sprites)\//;
      await show({ mapStyle: await ownStyle("light"), pins: some });
      await pause(3000);
      checkWords(await picture("letters-refused"), solid, 1);
      await tap(job, 0, -22, job.id);
      await tap(group, 0, -18, group.id);
      assert.deepEqual(server.asked.filter(isForPins), []);
      return { asked: [...new Set(server.asked)].slice(0, 20) };
    });
    await check("our style, with no signal and never seen", async () => {
      server.refuses = undefined;
      await server.keep({
        ...{ start: afton, mapStyle: await ownStyle("dark"), pins: some },
        ...{ look: "dark", textSize: 1 },
      });
      phone.closeApp();
      const before = server.asked.length;
      await phone.cutSignal();
      server.appClosed();
      phone.openApp();
      await pause(15_000);
      checkWords(await picture("no-signal"), solid, 1);
      await tap(job, 0, -22, job.id);
      await tap(group, 0, -18, group.id);
      assert.equal(server.asked.length, before, "The phone still had a signal.");
    });
    assert.deepEqual(problems, []);
  } finally {
    await phone.bringSignalBack();
    phone.setReduceMotion(true);
    server.stop();
  }

  async function checkOnTop(look: MapLook) {
    await check(`the picked pin and the live job on top, ${look}`, async () => {
      const pairs = (["picked", "live"] as const).flatMap((upper, row) => [
        // The lower pin 10 points to the left, then 10 points below.
        {
          upper: pinAt(`${upper} one`, -80, row * 130 - 60, upper),
          lower: pinAt(`left of ${upper}`, -90, row * 130 - 60),
          right: -18,
          below: -22,
        },
        {
          upper: pinAt(`${upper} two`, 80, row * 130 - 60, upper),
          lower: pinAt(`below ${upper}`, 80, row * 130 - 50),
          right: 12,
          below: -11,
        },
      ]);
      await show({ look, pins: pairs.flatMap(({ upper, lower }) => [upper, lower]) });
      const frame = await picture(`on-top-${look}`);
      checkWords(
        frame,
        pairs.map(({ upper }) => upper),
        1,
      );
      for (const { upper, lower, right, below } of pairs) {
        await tap(lower, right, below, lower.id);
        await tap(upper, 0, -22, upper.id);
      }
      return pairs.length;
    });
  }
};

type Moving = Awaited<ReturnType<typeof readFilm>> & { readonly slowestTenth: number };

function pinAt(name: string, right: number, below: number, look: Pin["look"] = "ordinary"): Pin {
  return { id: name, spoken: name, words: "$45", look, ...spotAt(right, below) };
}
