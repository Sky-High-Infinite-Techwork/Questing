import type {
  DataDrivenPropertyValueSpecification,
  ExpressionSpecification,
  LayerSpecification,
  StyleSpecification,
  SymbolLayerSpecification,
} from "@maplibre/maplibre-gl-style-spec";
import type { Flavor } from "@protomaps/basemaps";
import { layers } from "@protomaps/basemaps";

import type { MapColors, MapLook } from "./colors.ts";
import { mapColors } from "./colors.ts";

const area = "area";

/** One of the two looks of the map. `server` is where phones reach us, and every address in it is there. */
export function mapStyle(look: MapLook, server: string): StyleSpecification {
  const at = (path: string) => new URL("/map/", server).href + path;
  const other = look === "light" ? "dark" : "light";
  return {
    version: 8,
    name: `Harbor ${look}`,
    glyphs: at("fonts/{fontstack}/{range}.pbf"),
    // Only the first is drawn. Naming both means a saved map has the icons for either look.
    sprite: [
      { id: "default", url: at(`sprites/${look}`) },
      { id: other, url: at(`sprites/${other}`) },
    ],
    sources: { [area]: { type: "vector", url: at("area.json") } },
    layers: layers(area, inOurColors(mapColors[look]), { lang: "en" }).map((layer) =>
      likeTheDesign(layer, mapColors[look]),
    ),
  };
}

/** The few places where the design draws something its own way, besides its colors. */
function likeTheDesign(layer: LayerSpecification, { land }: MapColors): LayerSpecification {
  if (layer.type === "line" && layer.id === "roads_other") {
    return { ...layer, paint: { ...layer.paint, "line-dasharray": [3, 3] } };
  }
  if (layer.type !== "symbol") return layer;

  const layout = { ...layer.layout, ...ourWords[layer.id] };
  const words = layout["text-field"];
  if (words && JSON.stringify(words).includes("name:en")) layout["text-field"] = placeName;
  if (words) layout["text-size"] = bigEnough(layout["text-size"] ?? smallestWords);
  // The package puts the water's own color around its names, which makes them hard to read.
  const paint = words ? { ...layer.paint, "text-halo-color": land } : layer.paint;
  return { ...layer, layout, ...(paint && { paint }) };
}

type TextSize = DataDrivenPropertyValueSpecification<number>;

/** Labels of 12 and under are too small to read, and the package draws many of them that small. */
const smallestWords = 13;

/** The same size at every zoom, but never under the smallest. */
function bigEnough(size: TextSize): TextSize {
  if (typeof size === "number") return Math.max(size, smallestWords);
  if (!Array.isArray(size) || size[0] !== "interpolate") {
    throw new Error(`Can't tell how big these words are: ${JSON.stringify(size)}`);
  }
  // ["interpolate", how, ["zoom"], zoom, size, zoom, size, ...]. The zoom has to stay outermost.
  const parts: unknown[] = size;
  return parts.map((part, at) =>
    at > 3 && at % 2 === 0 ? ["max", smallestWords, part] : part,
  ) as ExpressionSpecification;
}

/** English, or the name on the sign. A name in other letters is left out: we have only Latin ones. */
const placeName: ExpressionSpecification = [
  "case",
  ["any", ["has", "name:en"], ["!", ["has", "script"]]],
  ["coalesce", ["get", "name:en"], ["get", "name"], ""],
  "",
];

const ourWords: Partial<Record<string, SymbolLayerSpecification["layout"]>> = {
  places_locality: {
    "text-font": ["Noto Sans Medium"],
    "text-transform": "uppercase",
    "text-letter-spacing": 0.1,
  },
  roads_shields: { "text-size": 13, "icon-size": 1.2 },
};

/** Protomaps' look with every color replaced by one of ours. */
function inOurColors(colors: MapColors): Flavor {
  const { land, mountainsAndWoods, water, waterNames, roads, mainRoads, roadEdges } = colors;
  const { dirtTracks, thinLines, smallNames } = colors;
  // Shops and other places aren't on the design's map. Leaving out `pois` leaves them out.
  return {
    background: land,
    earth: land,
    hospital: land,
    industrial: land,
    school: land,
    pedestrian: land,
    glacier: land,
    sand: land,
    beach: land,
    aerodrome: land,
    zoo: land,
    military: land,
    pier: land,
    roads_label_minor_halo: land,
    roads_label_major_halo: land,
    subplace_label_halo: land,
    city_label_halo: land,
    state_label_halo: land,
    address_label_halo: land,
    park_a: mountainsAndWoods,
    park_b: mountainsAndWoods,
    wood_a: mountainsAndWoods,
    wood_b: mountainsAndWoods,
    scrub_a: mountainsAndWoods,
    scrub_b: mountainsAndWoods,
    buildings: mountainsAndWoods,
    water,
    ocean_label: waterNames,
    runway: roads,
    tunnel_minor: roads,
    tunnel_link: roads,
    minor_service: roads,
    minor_a: roads,
    minor_b: roads,
    link: roads,
    bridges_minor: roads,
    bridges_link: roads,
    tunnel_major: mainRoads,
    tunnel_highway: mainRoads,
    major: mainRoads,
    highway: mainRoads,
    bridges_major: mainRoads,
    bridges_highway: mainRoads,
    tunnel_other_casing: roadEdges,
    tunnel_minor_casing: roadEdges,
    tunnel_link_casing: roadEdges,
    tunnel_major_casing: roadEdges,
    tunnel_highway_casing: roadEdges,
    minor_service_casing: roadEdges,
    minor_casing: roadEdges,
    link_casing: roadEdges,
    major_casing_early: roadEdges,
    major_casing_late: roadEdges,
    highway_casing_early: roadEdges,
    highway_casing_late: roadEdges,
    bridges_other_casing: roadEdges,
    bridges_minor_casing: roadEdges,
    bridges_link_casing: roadEdges,
    bridges_major_casing: roadEdges,
    bridges_highway_casing: roadEdges,
    other: dirtTracks,
    tunnel_other: dirtTracks,
    bridges_other: dirtTracks,
    railway: dirtTracks,
    boundaries: thinLines,
    roads_label_minor: smallNames,
    roads_label_major: smallNames,
    subplace_label: smallNames,
    city_label: smallNames,
    state_label: smallNames,
    country_label: smallNames,
    address_label: smallNames,
    landcover: {
      barren: land,
      farmland: land,
      glacier: land,
      grassland: land,
      urban_area: land,
      forest: mountainsAndWoods,
      scrub: mountainsAndWoods,
    },
  };
}
