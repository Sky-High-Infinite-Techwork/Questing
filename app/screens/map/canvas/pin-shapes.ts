// What a pin looks like, in points at the usual text size, from the spot it points at. The map, the clear
// boxes the screen reader finds, the taps and the script that draws the pictures all read it from here.
import type { MapSpot } from "./places";

/** Each look has its own colors. "ordinary" is pay, "On the way" and the rest. A bubble is a group of jobs. */
export type PinLook = "ordinary" | "help" | "booked" | "live" | "picked" | "bubble";

export interface Pin extends MapSpot {
  readonly id: string;
  /** What the screen reader says. */
  readonly spoken: string;
  readonly words: string;
  readonly look: PinLook;
  /** Only with the words "Help" and "Helping". */
  readonly hasHeart?: boolean;
  /** A small second line under the words. */
  readonly secondLine?: string;
  /** 1 when missing. */
  readonly opacity?: number;
}

export const WORDS = 13;
export const BUBBLE_WORDS = 15;
/** The heart and the space after it. */
export const HEART = 18;
/** A picture is a little bigger than its pin, so its shadow fits and small pins are still easy to tap. */
export const PICTURE_HEIGHT = 54;
export const PICTURE_SIDE = 4;
export const WIDTHS = [44, 56, 72, 92, 104, 128] as const;
/** The body's middle, above the spot. The body is 30 high with round ends, and the tip hangs below it. */
export const BODY_MIDDLE = 22;
export const BODY_ROUND = 15;
export const BUBBLE_MIDDLE = 18;
export const BUBBLE_ROUND = 22;
/** A whole pin from its top to the spot, with a little clear space above. */
const PIN_HEIGHT = 44;
/** The smallest thing a finger can tap well. */
const SMALLEST = 44;

/** How wide each letter of Noto Sans Medium is, in hundredths of the text size. Every other one is 62 at most. */
const letterWidths: Readonly<Record<string, number>> = {
  ...{ "/": 38, ",": 27, ".": 27, " ": 26, i: 27, l: 27, r: 42, f: 36, t: 38, s: 49 },
  ...{ m: 95, w: 81, W: 94, O: 78 },
  ...Object.fromEntries(Array.from("$0123456789", (sign) => [sign, 57])),
};

export const wordsWidth = (words: string) =>
  (Array.from(words).reduce((sum, letter) => sum + (letterWidths[letter] ?? 62), 0) * WORDS) / 100;

export function pinWidth({ words, look, hasHeart }: Pick<Pin, "words" | "look" | "hasHeart">) {
  if (look === "bubble") return BUBBLE_ROUND * 2;
  const needed = wordsWidth(words) + (hasHeart ? HEART : 0) + 18;
  return WIDTHS.find((width) => width >= needed) ?? 128;
}

/** The name of the picture under a pin's words. */
export function pictureName(pin: Pick<Pin, "words" | "look" | "hasHeart">): string {
  if (pin.look === "bubble") return "bubble";
  return `${pin.look}-${String(pinWidth(pin))}${pin.hasHeart ? "-heart" : ""}`;
}

/** True when a place this far right of a pin's spot and below it is on the pin's own shape. */
function isOnShape(pin: Pin, right: number, below: number): boolean {
  if (pin.look === "bubble") return Math.hypot(right, below + BUBBLE_MIDDLE) <= BUBBLE_ROUND;
  const pastStraightPart = Math.max(0, Math.abs(right) - (pinWidth(pin) / 2 - BODY_ROUND));
  const isOnBody = Math.hypot(pastStraightPart, below + BODY_MIDDLE) <= BODY_ROUND;
  return isOnBody || (below <= 0 && below > -BODY_MIDDLE && Math.abs(right) <= -below);
}

/** The picked pin is above all, then the live job. Of the rest, the map draws lower ones over higher ones. */
const rank = ({ look }: Pin) => (look === "picked" ? 0 : look === "live" ? 1 : 2);

/**
 * The pin a finger meant, out of the ones the map says are near it. It is the top one with its shape under the
 * finger, or else the one with its middle nearest.
 */
export function pinUnder(
  pins: readonly Pin[],
  finger: { readonly x: number; readonly y: number },
  textSize: number,
  placeOf: (pin: Pin) => { x: number; y: number },
): Pin | undefined {
  const near = pins
    .map((pin) => {
      const { x, y } = placeOf(pin);
      const [right, below] = [(finger.x - x) / textSize, (finger.y - y) / textSize];
      const middle = pin.look === "bubble" ? BUBBLE_MIDDLE : BODY_MIDDLE;
      return {
        pin,
        y,
        isHit: isOnShape(pin, right, below),
        far: Math.hypot(right, below + middle),
      };
    })
    .sort((one, other) => rank(one.pin) - rank(other.pin) || other.y - one.y);
  const top = near.find(({ isHit }) => isHit);
  return (top ?? near.sort((one, other) => one.far - other.far)[0])?.pin;
}

export interface PinBox {
  readonly pin: Pin;
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/**
 * A box over each pin whose middle can be seen. The last one lies on top, so it is the picked pin, over the live
 * job, over the rest. The phone itself says them from top to bottom and left to right, whatever their order here.
 */
export function pinBoxes(
  pins: readonly Pin[],
  textSize: number,
  placeOf: (pin: Pin) => { x: number; y: number },
  seen: { readonly width: number; readonly top: number; readonly bottom: number },
): PinBox[] {
  return pins
    .map((pin) => {
      const { x, y } = placeOf(pin);
      const width = Math.max(SMALLEST, pinWidth(pin) * textSize);
      const height = Math.max(SMALLEST, PIN_HEIGHT * textSize);
      const bottom = pin.look === "bubble" ? y - BUBBLE_MIDDLE * textSize + height / 2 : y;
      return { pin, left: x - width / 2, top: bottom - height, width, height };
    })
    .filter(({ left, top, width, height }) => {
      const [x, y] = [left + width / 2, top + height / 2];
      return x >= 0 && x <= seen.width && y >= seen.top && y <= seen.bottom;
    })
    .sort(
      (one, other) =>
        rank(other.pin) - rank(one.pin) || one.top - other.top || one.left - other.left,
    );
}
