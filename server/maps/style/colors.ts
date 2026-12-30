// Harbor's map colors, from the design. The rest of the map's look comes from Protomaps.

export interface MapColors {
  readonly land: string;
  readonly mountainsAndWoods: string;
  readonly water: string;
  readonly waterNames: string;
  readonly roads: string;
  readonly mainRoads: string;
  readonly roadEdges: string;
  readonly dirtTracks: string;
  readonly thinLines: string;
  readonly smallNames: string;
}

export type MapLook = "light" | "dark";

export const mapColors: Readonly<Record<MapLook, MapColors>> = {
  light: {
    land: "#EAF0F7",
    mountainsAndWoods: "#D9E2EE",
    water: "#8DB8E8",
    waterNames: "#2F6FB3",
    roads: "#FFFFFF",
    mainRoads: "#FFFFFF",
    roadEdges: "#B8C6D8",
    dirtTracks: "rgba(11,31,58,0.30)",
    thinLines: "rgba(11,31,58,0.07)",
    // The design's #6B7A90 is only 3.8 to 1 on the land. This is the same color, dark enough to read.
    smallNames: "#56647A",
  },
  dark: {
    land: "#0B1626",
    mountainsAndWoods: "#11203A",
    water: "#25578F",
    waterNames: "#7FB1EA",
    roads: "#24365A",
    mainRoads: "#3B5584",
    roadEdges: "#060E1A",
    dirtTracks: "rgba(255,255,255,0.20)",
    thinLines: "rgba(255,255,255,0.05)",
    smallNames: "#7F8FA8",
  },
};
