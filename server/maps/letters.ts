import type { SymbolLayerSpecification } from "@maplibre/maplibre-gl-style-spec";
import type { PMTiles } from "pmtiles";
import { createExpression } from "@maplibre/maplibre-gl-style-spec";
import { VectorTile } from "@mapbox/vector-tile";
import { PbfReader } from "pbf";

import { tileAt } from "./area-file.ts";
import { mapStyle } from "./style/map-style.ts";

/** The letters the app and the tiny map carry: plain and accented Latin, and long dashes and curly quotes. */
export const letterRanges = ["0-255", "256-511", "8192-8447"];

/**
 * Stops at a name with a letter we don't carry. The map library draws nothing in a tile until all its
 * letters are there, so one such name would take every other name and road sign of its tile away.
 */
export async function checkLetters(map: PMTiles): Promise<void> {
  const { minLon, minLat, maxLon, maxLat, minZoom, maxZoom } = await map.getHeader();
  for (let zoom = minZoom; zoom <= maxZoom; zoom++) {
    const first = tileAt(minLon, maxLat, zoom);
    const last = tileAt(maxLon, minLat, zoom);
    for (let x = first.x; x <= last.x; x++) {
      for (let y = first.y; y <= last.y; y++) {
        const tile = await map.getZxy(zoom, x, y);
        if (tile) checkTile(new VectorTile(new PbfReader(tile.data)), [zoom, x, y].join("/"));
      }
    }
  }
}

function checkTile(tile: VectorTile, address: string): void {
  for (const { from, textOf } of shownWords) {
    const layer = tile.layers[from];
    for (let at = 0; at < (layer?.length ?? 0); at++) {
      const text = textOf(layer?.feature(at).properties ?? {});
      const range = missingRange(text);
      if (range) {
        throw new Error(
          `"${text}" in tile ${address} needs the letters ${range}. Add them to the app first.`,
        );
      }
    }
  }
}

function missingRange(text: string): string | undefined {
  // The map writes some names in capitals.
  for (const letter of text + text.toUpperCase()) {
    const start = Math.floor((letter.codePointAt(0) ?? 0) / 256) * 256;
    const range = `${String(start)}-${String(start + 255)}`;
    if (!letterRanges.includes(range)) return range;
  }
  return undefined;
}

/** What our style writes from each of the map's layers. Both looks write the same words. */
const shownWords = mapStyle("light", "https://questing.invalid")
  .layers.filter((layer): layer is SymbolLayerSpecification => layer.type === "symbol")
  .flatMap((layer) => {
    const words = layer.layout?.["text-field"];
    const from = layer["source-layer"];
    if (!words || !from) return [];
    const made = createExpression(words, `${layer.id}.text-field`);
    if (made.result === "error") throw new Error(`The style's words in ${layer.id} can't be read.`);
    const textOf = (properties: Record<string, unknown>) =>
      String(made.value.evaluate({ zoom: 0 }, { type: "Point", properties }) ?? "");
    return [{ from, textOf }];
  });
