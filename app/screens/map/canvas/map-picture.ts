// Gets the picture under the pins: roads, water and names. The library can't say why a style or a tile
// failed, so the app asks for one of each itself before it hands the style over.
import { Directory, File, Paths } from "expo-file-system";

import { mapLand } from "../../../theme/colors";
import type { MapStyle } from "./map-files";
import type { MapLook } from "./places";

/**
 * What the map starts on, with nothing to download. It looks like land with nothing on it. Give it our own letters
 * before the map gets it: with no address for letters, a map with pins never starts on Android.
 */
export const plainStyles: Readonly<Record<MapLook, MapStyle>> = {
  light: plain(mapLand.light),
  dark: plain(mapLand.dark),
};

function plain(land: string): MapStyle {
  return {
    version: 8,
    sources: {},
    layers: [{ id: "land", type: "background", paint: { "background-color": land } }],
  };
}

export type MapPicture =
  /** The letters and icons in it are still the server's. */
  | { readonly status: "ready"; readonly style: MapStyle }
  /** The server answered, but not with a picture. */
  | { readonly status: "failed" }
  /** With the last style this phone got, if it ever got one. The library still has the tiles it drew lately. */
  | { readonly status: "noSignal"; readonly style: MapStyle | null };

class NoSignal extends Error {}

const LONGEST_WAIT_MS = 20_000;

/** Never rejects. */
export async function getMapPicture(serverUrl: string, look: MapLook): Promise<MapPicture> {
  const stop = new AbortController();
  const timer = setTimeout(() => {
    stop.abort();
  }, LONGEST_WAIT_MS);
  const ask = async (path: string) => {
    const answer = await fetch(`${serverUrl}/map/${path}`, { signal: stop.signal }).catch(() => {
      throw new NoSignal();
    });
    if (!answer.ok) throw new Error(`The map's ${path} gave ${String(answer.status)}.`);
    return answer;
  };
  try {
    const style = (await (await ask(`styles/${look}.json`)).json()) as MapStyle;
    const area = (await (await ask("area.json")).json()) as Area;
    await ask(middleTile(area));
    await keepStyle(look, style).catch(() => null);
    return { status: "ready", style };
  } catch (error) {
    if (!(error instanceof NoSignal)) return { status: "failed" };
    return { status: "noSignal", style: await readStyle(look).catch(() => null) };
  } finally {
    clearTimeout(timer);
  }
}

interface Area {
  readonly bounds: readonly [west: number, south: number, east: number, north: number];
  readonly minzoom: number;
}

/** The tile with the middle of the whole area, from the farthest out. */
function middleTile({ bounds: [west, south, east, north], minzoom }: Area): string {
  const across = 2 ** minzoom;
  const middle = (((south + north) / 2) * Math.PI) / 180;
  const x = Math.floor((((west + east) / 2 + 180) / 360) * across);
  const y = Math.floor(
    (0.5 - Math.log(Math.tan(Math.PI / 4 + middle / 2)) / (2 * Math.PI)) * across,
  );
  return `${[minzoom, x, y].join("/")}.mvt`;
}

const styles = () => new Directory(Paths.document, "map-styles");

async function keepStyle(look: MapLook, style: MapStyle): Promise<void> {
  const folder = styles();
  if (!folder.exists) folder.create();
  await new File(folder, `${look}.json`).write(new TextEncoder().encode(JSON.stringify(style)));
}

async function readStyle(look: MapLook): Promise<MapStyle | null> {
  const file = new File(styles(), `${look}.json`);
  return file.exists ? (JSON.parse(await file.text()) as MapStyle) : null;
}
