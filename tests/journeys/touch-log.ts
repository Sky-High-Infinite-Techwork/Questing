// Reads where each tap went out of the log the run saves of the simulated iPhone. The runs are public, so
// what comes out has only times, places on the screen and the names of programs.
import { type Entry, entriesIn, secondsBetween } from "./keyboard-log.ts";

const testHelper = "maestro-driver-iosUITests-Runner";
const tapPlace = / Tapping (\d+(?:\.\d+)?, \d+(?:\.\d+)?)$/;
const tapDone = / Tapping took \d+(?:\.\d+)?$/;
const gotTouch =
  /\[com\.apple\.UIKit:EventDispatch\] Sending UIEvent type: 0; subtype: 0; to window: /;
const actedOnTouch = /, Description: send gesture actions$/;

/** Whether it worked or not, the helper starts nothing else before this. */
const tapOver = / (?:Tapping took|Error tapping:) /;

/**
 * iOS itself looks at every touch, for swipes from the edge. So it says nothing about who a touch was for, but it
 * shows when each one started, also for a swipe, which the helper doesn't write down.
 */
const ios = "SpringBoard";
/** An app can get a touch a few thousandths of a second before iOS writes that it saw it. */
const appFirst = 0.1;
const isApp = (from: string) => from !== ios && /^[A-Za-z]+$/.test(from);

const iosSaw = ({ from, words }: Entry) => from === ios && gotTouch.test(words);

/** What belongs to a tap out of everything the log has until the next one. */
function partsOf(tap: Entry, untilNextTap: readonly Entry[]) {
  const over = untilNextTap.findIndex(
    ({ from, words }) => from === testHelper && tapOver.test(words),
  );
  if (over === -1) return { sawIt: untilNextTap.some(iosSaw), own: untilNextTap };
  const during = untilNextTap.slice(0, over);
  // Nobody saw this tap, so a touch after it is another one.
  if (!during.some(iosSaw)) return { sawIt: false, own: during };
  const nextTouch = untilNextTap.slice(over).find(iosSaw);
  if (!nextTouch) return { sawIt: true, own: untilNextTap };
  const end = secondsBetween(tap.at, nextTouch.at) - appFirst;
  const own = untilNextTap.filter(
    (entry, index) => index < over || secondsBetween(tap.at, entry.at) < end,
  );
  return { sawIt: true, own };
}

/**
 * For each tap: when and where the test helper tapped, which app got the touch, how soon, and whether that app
 * acted on it. So a tap that never arrived, one that went to the wrong place and one the app did nothing with each
 * look different. A tap ends where the next touch starts, a swipe too. What an app does after that isn't counted.
 * In the run of issue 805, the one tap that did nothing was 0.220 s long. The 165 others were 0.08 to 0.14 s.
 */
export function touchStory(log: string): string[] {
  const entries = entriesIn(log);
  const taps = entries.flatMap((tap, index) => {
    const place = tap.from === testHelper ? tapPlace.exec(tap.words)?.[1] : undefined;
    return place === undefined ? [] : [{ tap, index, place }];
  });
  return taps.map(({ tap, index, place }, number) => {
    const untilNextTap = entries.slice(index + 1, taps[number + 1]?.index);
    const { sawIt, own } = partsOf(tap, untilNextTap);
    const touches = own.filter(({ from, words }) => isApp(from) && gotTouch.test(words));
    const ends = [...new Set(touches.map(({ from }) => from))].map((app) => {
      const first = own.findIndex((entry) => entry.from === app && touches.includes(entry));
      const last = own.findLastIndex((entry) => entry.from === app && touches.includes(entry));
      const from = own[first]?.at ?? tap.at;
      const got = `${app} got it after ${secondsBetween(tap.at, from).toFixed(3)} s`;
      if (last === first) return `${got} and NEVER SAW IT END`;
      const held = secondsBetween(from, own[last]?.at ?? from).toFixed(3);
      // An app also acts on a finger that only comes down. A tap is done when the finger is gone.
      const acted = own
        .slice(last)
        .some(({ from: who, words }) => who === app && actedOnTouch.test(words));
      return `${got}, for ${held} s, and ${acted ? "acted on it" : "DIDN'T ACT ON IT"}`;
    });
    const nobody = sawIt ? "NO APP GOT IT" : "NO APP GOT IT, and iOS didn't see it either";
    const isDone = untilNextTap.some(
      ({ from, words }) => from === testHelper && tapDone.test(words),
    );
    return [
      `${tap.clock} a tap at ${place}`,
      ends.length > 0 ? ends.join(", ") : nobody,
      ...(isDone ? [] : ["the test helper never said it was done"]),
    ].join(": ");
  });
}
