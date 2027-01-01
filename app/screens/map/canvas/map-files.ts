// The map's letters and icons, carried by the app. The map library hides every pin near a name whose letters
// it can't get, so it must never have to ask our server for them.
import type { StyleSpecification } from "@maplibre/maplibre-react-native";
import { Asset } from "expo-asset";
import Constants from "expo-constants";
import { Directory, File, Paths } from "expo-file-system";

import darkPlaces from "../../../assets/map/dark.json";
import darkPlacesSharp from "../../../assets/map/dark-2x.json";
import lightPlaces from "../../../assets/map/light.json";
import lightPlacesSharp from "../../../assets/map/light-2x.json";

export type MapStyle = StyleSpecification;

/** Each folder of letters is named as the style asks for it. */
const letters: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  "Noto Sans Regular": {
    "0-255": require("../../../assets/map/regular-0-255.pbf") as number,
    "256-511": require("../../../assets/map/regular-256-511.pbf") as number,
    "8192-8447": require("../../../assets/map/regular-8192-8447.pbf") as number,
  },
  "Noto Sans Medium": {
    "0-255": require("../../../assets/map/medium-0-255.pbf") as number,
    "256-511": require("../../../assets/map/medium-256-511.pbf") as number,
    "8192-8447": require("../../../assets/map/medium-8192-8447.pbf") as number,
  },
  "Noto Sans Italic": {
    "0-255": require("../../../assets/map/italic-0-255.pbf") as number,
    "256-511": require("../../../assets/map/italic-256-511.pbf") as number,
    "8192-8447": require("../../../assets/map/italic-8192-8447.pbf") as number,
  },
};

/** A sheet of icons, and where each one is on it. The library looks for "@2x" in the name of a sharper one. */
const icons: Readonly<Record<string, { readonly sheet: number; readonly places: object }>> = {
  light: { sheet: require("../../../assets/map/light.png") as number, places: lightPlaces },
  "light@2x": {
    sheet: require("../../../assets/map/light-2x.png") as number,
    places: lightPlacesSharp,
  },
  dark: { sheet: require("../../../assets/map/dark.png") as number, places: darkPlaces },
  "dark@2x": {
    sheet: require("../../../assets/map/dark-2x.png") as number,
    places: darkPlacesSharp,
  },
};

const DONE = "done";

async function copyCarried(carried: number, to: File): Promise<void> {
  const { name, type, hash, uri } = Asset.fromModule(carried);
  // Asked for again without its size. Android gives a picture with a size as a name in the app, not as a file.
  const { localUri } = await new Asset({ name, type, hash, uri }).downloadAsync();
  if (!localUri) throw new Error("The phone couldn't open one of the map's own files.");
  await to.write(await new File(localUri).bytes());
}

async function copyAll(): Promise<string> {
  const { commit } = Constants.expoConfig?.extra as { commit?: string };
  const all = new Directory(Paths.document, "map-files");
  const folder = new Directory(all, commit ?? "development");
  // Written last, so a copy that was stopped halfway is made again.
  const done = new File(folder, DONE);
  if (done.exists && commit !== undefined) return folder.uri.replace(/\/$/, "");
  // What an older version of the app left is of no use to this one.
  if (all.exists) all.delete();
  const sprites = new Directory(folder, "sprites");
  sprites.create({ intermediates: true });
  for (const [name, { sheet, places }] of Object.entries(icons)) {
    await copyCarried(sheet, new File(sprites, `${name}.png`));
    await new File(sprites, `${name}.json`).write(new TextEncoder().encode(JSON.stringify(places)));
  }
  for (const [name, ranges] of Object.entries(letters)) {
    const font = new Directory(folder, "fonts", name);
    font.create({ intermediates: true });
    for (const [range, carried] of Object.entries(ranges))
      await copyCarried(carried, new File(font, `${range}.pbf`));
  }
  await done.write(new Uint8Array());
  return folder.uri.replace(/\/$/, "");
}

let ready: Promise<string> | undefined;

/** Puts the map's letters and icons where the library can read them, once, and gives their folder's address. */
export function prepareMapFiles(): Promise<string> {
  ready ??= copyAll().catch((error: unknown) => {
    // The next map tries again.
    ready = undefined;
    throw error;
  });
  return ready;
}

/** The same style, with its letters and icons read from the folder on the phone. */
export function withOwnFiles(style: MapStyle, folder: string): MapStyle {
  const own = (address: string) => `${folder}/sprites/${address.split("/").at(-1) ?? ""}`;
  const { sprite } = style;
  return {
    ...style,
    glyphs: `${folder}/fonts/{fontstack}/{range}.pbf`,
    ...(sprite && {
      sprite:
        typeof sprite === "string"
          ? own(sprite)
          : sprite.map(({ id, url }) => ({ id, url: own(url) })),
    }),
  };
}
