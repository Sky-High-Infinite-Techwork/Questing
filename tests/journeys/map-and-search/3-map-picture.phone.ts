// The map's own picture, from our server and its tiny map file: what shows when it can't come, that it is really
// drawn, that light and dark keep the place, and that it still draws later with no signal.
import assert from "node:assert/strict";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";

import type { MapSaid, MapSetup } from "../../../app/journey/map-setup.ts";
import { type MapLook, type MapView, onScreen } from "../../../app/screens/map/canvas/places.ts";
import { mapColors } from "../../../server/maps/style/colors.ts";
import type { PhoneJourney } from "../phone-journey.ts";
import { waitUntil } from "../wait.ts";
import { afton, spotAt } from "./pins.ts";
import { startProofServer } from "./proof-server.ts";
import { countOf, type Frame, readPicture, wordsOn } from "./recording.ts";

/** Where the map file has the town's own name. */
const town = { lat: 42.72528, lng: -110.9334 };

/** Away from the town's name, so neither covers it. */
const pins = ([-1, 1] as const).map((side) => ({
  ...{ id: `Job ${side < 0 ? "left" : "right"}`, words: "$45", look: "ordinary" as const },
  ...{ spoken: "A job", ...spotAt(side * 110, 150) },
}));

export const journey: PhoneJourney = async (phone) => {
  const server = await startProofServer(phone.world.serverUrl);
  let size = { width: 0, height: 0 };
  const show = async (look: MapLook, picture: MapSaid["picture"]) => {
    const setup: MapSetup = { start: afton, mapStyle: null, pins, look, textSize: 1 };
    await server.show(setup);
    await waitUntil(`the picture to be "${picture}"`, 60_000, () => {
      assert.notEqual(server.said?.state, "can't start");
      return server.said?.picture === picture;
    });
    size = server.said?.size ?? size;
    await pause(4000);
  };
  const look = async (name: string, colors: MapLook, view: MapView = afton) => {
    const file = join(phone.proof, `${name}.png`);
    phone.screenshot(file);
    const frame = await readPicture(file, size.width);
    for (const pin of pins) {
      const words = wordsOn(frame, pin, onScreen(pin, view, size), 1);
      assert.ok(words && Math.min(...words.sides, ...words.ends) >= 3, `${name}: a pin is gone.`);
    }
    return drawn(frame, colors, onScreen(town, view, size));
  };
  const assertPlain = (name: string, found: ReturnType<typeof drawn>) => {
    console.info(name, found);
    // The pins' own soft edges have up to about 25 pixels of the roads' color. A drawn map has thousands.
    assert.ok(
      found.roads < 200 && found.name === 0,
      `${name} isn't plain: ${JSON.stringify(found)}`,
    );
  };
  const assertDrawn = (name: string, found: ReturnType<typeof drawn>) => {
    console.info(name, found);
    assert.ok(found.roads > 2000 && found.name > 60, `${name}: ${JSON.stringify(found)}`);
  };
  /** With no signal the app can't tell the run anything, so the run only looks. */
  const openWithNoSignal = async () => {
    phone.closeApp();
    await phone.cutSignal();
    server.appClosed();
    const before = server.asked.length;
    phone.openApp();
    await pause(20_000);
    return () => {
      assert.equal(server.asked.length, before, "The phone still had a signal.");
    };
  };

  try {
    phone.relay.passTo(server.url);
    phone.openApp();

    // Nothing of the map has ever reached this phone.
    server.refuses = /\/map\//;
    await show("light", "failed");
    assertPlain("everything refused", await look("refused-all", "light"));
    const hadNoSignal = await openWithNoSignal();
    assertPlain("no signal and never seen", await look("never-seen", "light"));
    hadNoSignal();
    await phone.bringSignalBack();

    for (const [what, address] of Object.entries({
      style: /\/map\/styles\//,
      area: /\/map\/area\.json/,
      tile: /\/map\/\d+\//,
    })) {
      server.refuses = address;
      await show("light", "failed");
      assertPlain(`${what} refused`, await look(`refused-${what}`, "light"));
    }

    server.refuses = undefined;
    await show("light", "ready");
    assertDrawn("light", await look("drawn-light", "light"));

    await server.move([{ ...afton, lat: afton.lat + 0.002, zoom: 13.6, ms: 1000 }]);
    const before = server.said?.view;
    await show("dark", "ready");
    const after = server.said?.view;
    assert.ok(typeof before === "object" && typeof after === "object");
    for (const part of ["lat", "lng", "zoom"] as const)
      assert.ok(Math.abs(before[part] - after[part]) < 0.0001, JSON.stringify({ before, after }));
    assertDrawn("dark", await look("drawn-dark", "dark", after));

    // Opens where the map starts, which was only seen in light. The tiles are the same for both.
    const hadNoSignalAgain = await openWithNoSignal();
    assertDrawn("dark, no signal", await look("seen-before", "dark"));
    hadNoSignalAgain();

    assert.deepEqual(
      server.asked.filter((url) => /\/(fonts|sprites)\//.test(url)),
      [],
    );
  } finally {
    await phone.bringSignalBack();
    server.stop();
  }
};

/** How many pixels of the map are roads, and how many around the town's spot are its name. */
function drawn(frame: Frame, look: MapLook, spot: { readonly x: number; readonly y: number }) {
  const { mainRoads, roadEdges, smallNames } = mapColors[look];
  // Light roads are white like the pins' own edges, so there the roads' edges are counted.
  return {
    roads: countOf(frame, look === "light" ? roadEdges : mainRoads),
    name: countOf(frame, smallNames, {
      ...{ left: spot.x - 35, right: spot.x + 35, top: spot.y - 25, bottom: spot.y + 25 },
    }),
  };
}
