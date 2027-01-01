import { pinPictures } from "./pin-pictures";
import { type Pin, pinBoxes, pinUnder, pinWidth, pictureName } from "./pin-shapes";

const pin = (id: string, more: Partial<Pin> = {}): Pin => ({
  ...{ id, spoken: `Job ${id}`, words: "$45", look: "ordinary", lat: 0, lng: 0 },
  ...more,
});

/** Every label the design has, in the look it has there. */
const labels: Pick<Pin, "words" | "look" | "hasHeart">[] = [
  ...(["$45", "$1,250", "$20/hr", "On the way", "Applied", "Offer sent", "Claimed"] as const).map(
    (words) => ({ words, look: "ordinary" as const }),
  ),
  { words: "Help", look: "help", hasHeart: true },
  { words: "Booked", look: "booked" },
  { words: "Helping", look: "booked", hasHeart: true },
  { words: "Working now", look: "live" },
  { words: "Helping now", look: "live" },
  { words: "$45", look: "picked" },
  { words: "Help", look: "picked", hasHeart: true },
  { words: "Helping", look: "picked", hasHeart: true },
  { words: "500", look: "bubble" },
];

test.each(labels)("$words in the $look look has a picture", (shown) => {
  expect(Object.keys(pinPictures.light)).toContain(pictureName(shown));
  expect(Object.keys(pinPictures.dark)).toContain(pictureName(shown));
});

test("a longer label gets a wider pin", () => {
  const widths = ["$5", "$20/hr", "Offer sent", "Working now"].map((words) =>
    pinWidth({ words, look: "ordinary" }),
  );
  expect(widths).toEqual([...new Set(widths)].sort((one, other) => one - other));
});

describe("the pin under a finger", () => {
  const at = (places: Record<string, [x: number, y: number]>) => (shown: Pin) => {
    const [x, y] = places[shown.id] ?? [0, 0];
    return { x, y };
  };

  test.each([
    ["near its top", 0, -36],
    ["at its side", 20, -22],
    ["at its tip", 0, -1],
  ])("is the one pin, %s", (_, x, y) => {
    expect(pinUnder([pin("a")], { x, y }, 1, at({}))?.id).toBe("a");
  });

  test("is the lower of two that lie over each other", () => {
    const places = at({ high: [0, 0], low: [0, 10] });
    expect(pinUnder([pin("low"), pin("high")], { x: 0, y: -20 }, 1, places)?.id).toBe("low");
    expect(pinUnder([pin("low"), pin("high")], { x: 0, y: -35 }, 1, places)?.id).toBe("high");
  });

  test.each(["picked", "live"] as const)("is the %s one, over a lower one", (look) => {
    const places = at({ top: [0, 0], low: [0, 10] });
    const pins = [pin("low"), pin("top", { look })];
    expect(pinUnder(pins, { x: 0, y: -20 }, 1, places)?.id).toBe("top");
    // The part of the lower one that shows under it.
    expect(pinUnder(pins, { x: 15, y: 0 }, 1, places)?.id).toBe("low");
  });

  test("is the nearest one when the finger is on no shape", () => {
    const places = at({ left: [0, 0], right: [60, 0] });
    expect(pinUnder([pin("left"), pin("right")], { x: 33, y: -22 }, 1, places)?.id).toBe("right");
  });

  test("grows with the text", () => {
    const places = at({ big: [0, 0], near: [0, -60] });
    const pins = [pin("big"), pin("near")];
    expect(pinUnder(pins, { x: 0, y: -65 }, 2, places)?.id).toBe("big");
    expect(pinUnder(pins, { x: 0, y: -65 }, 1, places)?.id).toBe("near");
  });

  test("is none when there are no pins", () => {
    expect(pinUnder([], { x: 0, y: 0 }, 1, at({}))).toBeUndefined();
  });
});

describe("the boxes for the screen reader", () => {
  const seen = { width: 400, top: 100, bottom: 700 };
  const place = ({ lng, lat }: Pin) => ({ x: lng, y: lat });

  test("put the picked pin on top, over the live job, over the rest", () => {
    const pins = [
      pin("low", { lng: 100, lat: 500 }),
      pin("right", { lng: 200, lat: 300 }),
      pin("left", { lng: 100, lat: 300 }),
      pin("live", { lng: 100, lat: 600, look: "live" }),
      pin("picked", { lng: 100, lat: 650, look: "picked" }),
    ];
    expect(pinBoxes(pins, 1, place, seen).map((box) => box.pin.id)).toEqual([
      "left",
      "right",
      "low",
      "live",
      "picked",
    ]);
  });

  test("leave out a pin whose middle can't be seen", () => {
    const pins = [
      pin("half off the side", { lng: 2, lat: 300 }),
      pin("off the side", { lng: -2, lat: 300 }),
      pin("under the top", { lng: 100, lat: 110 }),
      pin("under the bottom", { lng: 100, lat: 730 }),
    ];
    expect(pinBoxes(pins, 1, place, seen).map((box) => box.pin.id)).toEqual(["half off the side"]);
  });

  test.each([0.823, 1, 3.571])("are big enough to touch at text size %d", (textSize) => {
    const pins = [
      pin("a", { lng: 200, lat: 400 }),
      pin("b", { lng: 200, lat: 400, look: "bubble" }),
    ];
    for (const { width, height } of pinBoxes(pins, textSize, place, seen)) {
      expect(width).toBeGreaterThanOrEqual(44);
      expect(height).toBeGreaterThanOrEqual(44);
    }
  });
});
