// The 24 looks of the year, two a month, that follow the real seasons in Star Valley.
/** One look: how much of each thing there is, mostly from 0 (none) to 1 (full). */
export interface Season {
  /** The snow line on the peaks, in feet. */
  snowLine: number;
  valleySnow: number;
  /** Lifts the ground and loads the pines. */
  snowDepth: number;
  /** The last or first patches of snow on open ground. */
  snowPatches: number;
  aspenLeaves: number;
  grass: number;
  yellowFlowers: number;
  blueFlowers: number;
  redFlowers: number;
  whiteFlowers: number;
  hayBales: number;
  fallingSnow: number;
  driftingSeeds: number;
  fallingLeaves: number;
  meadow: string;
  aspen: string;
}

// Each row runs from early January to late December.
// prettier-ignore
const YEAR: { [Name in keyof Season]: readonly Season[Name][] } = {
  // Bare by early June and white again by November, as the nearest mountain snow station records.
  snowLine:      [4800, 4800, 4800, 4800, 4900, 5300, 5700, 6300, 7000, 7700, 8500, 9400, 10200, 11300, 12600, 12800, 12000, 10500, 9700, 8600, 7300, 6300, 5500, 4900],
  valleySnow:    [1, 1, 1, 1, 1, 1, .86, .12, .02, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, .1, .9, 1, 1],
  snowDepth:     [.54, .7, .87, 1, .88, .68, .38, .08, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, .07, .2, .37],
  snowPatches:   [0, 0, 0, 0, 0, 0, 0, 1.3, .66, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, .8, 1.3, 0, 0],
  aspenLeaves:   [0, 0, 0, 0, 0, 0, 0, .1, .35, .72, .92, 1, 1, 1, 1, 1, 1, 1, .92, .38, .05, 0, 0, 0],
  grass:         [0, 0, 0, 0, 0, 0, .05, .32, .52, .76, .96, 1.1, 1.25, 1.35, .72, .8, .92, .88, .82, .66, .42, .14, 0, 0],
  yellowFlowers: [0, 0, 0, 0, 0, 0, 0, .12, .45, 1, 1, .8, .45, .15, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  blueFlowers:   [0, 0, 0, 0, 0, 0, 0, 0, 0, .3, .8, 1, 1, .8, .4, .1, 0, 0, 0, 0, 0, 0, 0, 0],
  redFlowers:    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, .12, .6, 1, 1, .6, .15, 0, 0, 0, 0, 0, 0, 0, 0],
  whiteFlowers:  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, .35, .8, 1.05, .9, .6, .25, 0, 0, 0, 0, 0, 0, 0],
  hayBales:      [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0],
  fallingSnow:   [1, .8, 1, .7, .5, .1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, .45, .8, 1, 1],
  driftingSeeds: [0, 0, 0, 0, 0, 0, 0, 0, .2, .8, 1, 1, 1, .9, .8, .6, .2, 0, 0, 0, 0, 0, 0, 0],
  fallingLeaves: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, .1, .7, 1, 1, .25, 0, 0, 0],
  meadow: ["#A89A78", "#A89A78", "#A89A78", "#A89A78", "#A89A78", "#A3976F", "#9C9A66", "#8CA35F", "#79AB5C", "#6CB05B", "#66B05A", "#6FB05C", "#82B260", "#9BB265", "#B4B168", "#CBAF66", "#CFAE6A", "#D0AA68", "#C8A268", "#BC996A", "#AE946F", "#A99675", "#A89A78", "#A89A78"],
  aspen:  ["#A79D96", "#A79D96", "#A79D96", "#A79D96", "#A79D96", "#A79D96", "#A59E8E", "#A3AB7C", "#9CC46A", "#86BE60", "#74B25A", "#6CAC58", "#68A857", "#68A557", "#70A657", "#96AE54", "#B3B34F", "#EBB53C", "#F0A836", "#C99147", "#AC9A8A", "#A79D96", "#A79D96", "#A79D96"],
};

export const LOOKS_IN_A_YEAR = 24;

/** The look for a date: the first half of a month is days 1 to 15. */
export function lookAt(date: Date): number {
  return date.getMonth() * 2 + (date.getDate() > 15 ? 1 : 0);
}

export function seasonOf(look: number): Season {
  const entry = <Name extends keyof Season>(name: Name): Season[Name] => {
    const value = YEAR[name][look];
    if (value === undefined) throw new Error(`There is no look ${String(look)} for ${name}.`);
    return value;
  };
  return {
    snowLine: entry("snowLine"),
    valleySnow: entry("valleySnow"),
    snowDepth: entry("snowDepth"),
    snowPatches: entry("snowPatches"),
    aspenLeaves: entry("aspenLeaves"),
    grass: entry("grass"),
    yellowFlowers: entry("yellowFlowers"),
    blueFlowers: entry("blueFlowers"),
    redFlowers: entry("redFlowers"),
    whiteFlowers: entry("whiteFlowers"),
    hayBales: entry("hayBales"),
    fallingSnow: entry("fallingSnow"),
    driftingSeeds: entry("driftingSeeds"),
    fallingLeaves: entry("fallingLeaves"),
    meadow: entry("meadow"),
    aspen: entry("aspen"),
  };
}
