import assert from "node:assert/strict";
import { test } from "node:test";

import sharp from "sharp";

import {
  BUBBLE_MIDDLE,
  BUBBLE_ROUND,
  type Pin,
  pinWidth,
} from "../../../app/screens/map/canvas/pin-shapes.ts";
import { labels } from "./pins.ts";
import { countOf, DOT, movingTips, readPicture, tipDistances, wordsOn } from "./recording.ts";

const size = { width: 360, height: 400 };
/** Made like a picture from a phone with 3 pixels for each point. */
const draw = async (shapes: string) =>
  readPicture(
    await sharp(
      Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 400" width="1080" height="1200"><rect width="360" height="400" fill="#d0dce8"/>${shapes}</svg>`,
      ),
    )
      .png()
      .toBuffer(),
    size.width,
  );

/** A dot, and a live pin whose tip is this far from where it should be. */
const pinOnDot = (x: number, y: number, right = 0, below = 0) => {
  const [tipX, tipY] = [x + right, y - 1 + below];
  return `<circle cx="${String(x)}" cy="${String(y)}" r="${String(DOT)}" fill="#e60000"/>
    <rect x="${String(tipX - 30)}" y="${String(tipY - 36)}" width="60" height="30" rx="15" fill="#0a7d3c"/>
    <path d="M${String(tipX - 7)} ${String(tipY - 8)}h14l-7 8z" fill="#0a7d3c"/>`;
};

test("says how far each tip is from its dot", async () => {
  const frame = await draw(
    pinOnDot(60, 180) + pinOnDot(180, 180, 0, -8) + pinOnDot(290, 180, 9) + pinOnDot(60, 300),
  );
  const found = tipDistances(frame).sort((one, other) => one - other);
  assert.equal(found.length, 4);
  for (const [i, near] of [0, 0, 8, 9].entries())
    assert.ok(Math.abs((found[i] ?? NaN) - near) < 1.2, JSON.stringify(found));
});

test("a dot with no pin near it counts as far off, and one half behind the edge doesn't count", async () => {
  const dot = (x: number) =>
    `<circle cx="${String(x)}" cy="200" r="${String(DOT)}" fill="#e60000"/>`;
  assert.deepEqual(tipDistances(await draw(dot(180) + dot(2))), [99]);
});

test("on a moving map, a dot near the edge may wait for its pin, and one well inside may not", async () => {
  const dot = (x: number, y: number) =>
    `<circle cx="${String(x)}" cy="${String(y)}" r="${String(DOT)}" fill="#e60000"/>`;
  assert.deepEqual(movingTips(await draw(dot(180, 340) + dot(60, 240))).distances, []);
  assert.deepEqual(movingTips(await draw(dot(180, 240))).distances, [99]);
  // A pin that is there, in the wrong place, counts everywhere.
  const [far = 0] = movingTips(await draw(pinOnDot(60, 340, 9))).distances;
  assert.ok(Math.abs(far - 9) < 1.2, String(far));
});

test("on a moving map, a part that just came in may wait for its pins, and a pin that was there may not go", async () => {
  const dot = (x: number, y: number) =>
    `<circle cx="${String(x)}" cy="${String(y)}" r="${String(DOT)}" fill="#e60000"/>`;
  const pins = pinOnDot(80, 160) + pinOnDot(180, 160) + pinOnDot(280, 160);
  const cameIn = await draw(pins + dot(150, 240) + dot(210, 240));
  const late = movingTips(cameIn, 3);
  assert.deepEqual([late.distances.length, late.dots, late.bare, late.waiting], [3, 5, 2, 2]);
  // The same picture when all 5 dots had their pins before, when only one could have come in, and at the start.
  for (const dotsBefore of [5, 4, undefined]) {
    const gone = movingTips(cameIn, dotsBefore);
    assert.equal(gone.distances.filter((distance) => distance === 99).length, 2);
    assert.equal(gone.waiting, 0);
  }
  // More came in, but more pins are missing than that, so some that were there have gone.
  const most = movingTips(await draw(pinOnDot(80, 160) + dot(150, 240) + dot(210, 240)), 2);
  assert.deepEqual([most.distances.length, most.waiting], [3, 0]);
  // A pin in the wrong place never waits.
  const wrong = movingTips(await draw(pins + pinOnDot(150, 260, 9) + dot(230, 260)), 3);
  assert.ok(Math.max(...wrong.distances) > 8, JSON.stringify(wrong));
});

test("counts the pixels of one color, under the bar or in a box", async () => {
  const frame = await draw(`<rect x="100" y="200" width="20" height="10" fill="#c9a87c"/>`);
  assert.equal(countOf(frame, "#c9a87c"), 20 * 10 * 4);
  assert.equal(countOf(frame, "#c9a87c", { left: 110, right: 200, top: 0, bottom: 400 }), 400);
  assert.equal(countOf(frame, "#123456"), 0);
});

const pin = labels.find(({ words }) => words === "Working now") as Pin;
/** The pin's body with words this wide on it, this far from its middle. */
const body = (wide: number, aside = 0) => {
  const width = pinWidth(pin);
  return `<rect x="${String(180 - width / 2)}" y="163" width="${String(width)}" height="30" rx="15" fill="#0a7d3c"/>
    <rect x="${String(180 - wide / 2 + aside)}" y="173" width="${String(wide)}" height="10" fill="#fff"/>`;
};

test("says how far the words on a pin are from its edges", async () => {
  const width = pinWidth(pin);
  const seen = wordsOn(await draw(body(width - 20)), pin, { x: 180, y: 200 }, 1);
  assert.ok(seen);
  for (const side of [...seen.sides, ...seen.ends])
    assert.ok(Math.abs(side - 10) < 1, String(side));
  assert.ok(Math.abs(seen.width - (width - 20)) < 1, String(seen.width));
});

test("sees words that run over a pin's edge, and a pin with no words", async () => {
  const over = wordsOn(await draw(body(60, 30)), pin, { x: 180, y: 200 }, 1);
  assert.ok(over && over.sides[1] <= 3, JSON.stringify(over));
  assert.equal(wordsOn(await draw(body(0)), pin, { x: 180, y: 200 }, 1), undefined);
});

test("doesn't take the ring around a bubble for words", async () => {
  const bubble = labels.find(({ look }) => look === "bubble") as Pin;
  const middle = 200 - BUBBLE_MIDDLE;
  const drawn = (aside: number) =>
    draw(`<circle cx="180" cy="${String(middle)}" r="${String(BUBBLE_ROUND)}" fill="#fff"/>
      <circle cx="180" cy="${String(middle)}" r="${String(BUBBLE_ROUND - 3)}" fill="#1d5fa8"/>
      <rect x="${String(170 + aside)}" y="${String(middle - 5)}" width="20" height="10" fill="#fff"/>`);
  const good = wordsOn(await drawn(0), bubble, { x: 180, y: 200 }, 1);
  assert.ok(good && Math.abs(good.width - 20) < 1, JSON.stringify(good));
  const over = wordsOn(await drawn(BUBBLE_ROUND - 14), bubble, { x: 180, y: 200 }, 1);
  assert.ok(over && over.sides[1] <= 3, JSON.stringify(over));
});
