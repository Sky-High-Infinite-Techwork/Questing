// Reads where each tap went out of the log the run saves of the simulated iPhone. The runs are public, so
// what comes out has only times, places on the screen and the names of programs.
import { entriesIn, secondsBetween } from "./keyboard-log.ts";

const testHelper = "maestro-driver-iosUITests-Runner";
const tapPlace = / Tapping (\d+(?:\.\d+)?, \d+(?:\.\d+)?)$/;
const tapDone = / Tapping took \d+(?:\.\d+)?$/;
const gotTouch =
  /\[com\.apple\.UIKit:EventDispatch\] Sending UIEvent type: 0; subtype: 0; to window: /;
const actedOnTouch = /, Description: send gesture actions$/;

/** iOS itself looks at every touch, for swipes from the edge, so it says nothing about who a tap was for. */
const ios = "SpringBoard";

/**
 * For each tap: when and where the test helper tapped, which app got a touch before the next tap, how soon, and
 * whether that app acted on it. So a tap that never arrived, one that went to the wrong place and one the app
 * did nothing with each look different. A touch long after the tap is another one, like a swipe.
 */
export function touchStory(log: string): string[] {
  const entries = entriesIn(log);
  const taps = entries.flatMap(({ from, words }, index) => {
    const place = from === testHelper ? tapPlace.exec(words)?.[1] : undefined;
    return place === undefined ? [] : [{ index, place }];
  });
  return taps.map(({ index, place }, number) => {
    const [tap, ...after] = entries.slice(index, taps[number + 1]?.index);
    if (tap === undefined) return place;
    const delays = new Map<string, string>();
    for (const { at, from, words } of after)
      if (from !== ios && /^[A-Za-z]+$/.test(from) && gotTouch.test(words) && !delays.has(from))
        delays.set(from, secondsBetween(tap.at, at).toFixed(3));
    const ends = [...delays].map(([app, delay]) => {
      const acted = after.some(({ from, words }) => from === app && actedOnTouch.test(words));
      return `${app} got it after ${delay} s and ${acted ? "acted on it" : "DIDN'T ACT ON IT"}`;
    });
    const isDone = after.some(({ from, words }) => from === testHelper && tapDone.test(words));
    return [
      `${tap.clock} a tap at ${place}`,
      ends.length > 0 ? ends.join(", ") : "NO APP GOT IT",
      ...(isDone ? [] : ["the test helper never said it was done"]),
    ].join(": ");
  });
}
