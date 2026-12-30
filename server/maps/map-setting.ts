// On its own, because Next also builds what checks settings for a place without files.

export type MapPlace = { readonly folder: string } | { readonly address: string };

/** Reads the QUESTING_MAP_SOURCE setting. Without it there is no map, and the rest still works. */
export function readMapSetting(setting: string | undefined): MapPlace | undefined {
  if (!setting) return undefined;
  if (setting.startsWith("https://") && URL.canParse(setting)) return { address: setting };
  if (setting.includes("://")) {
    throw new Error("QUESTING_MAP_SOURCE must be a folder or an https address.");
  }
  return { folder: setting };
}
