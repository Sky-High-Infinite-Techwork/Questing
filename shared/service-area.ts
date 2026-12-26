// Where Questing is open. The app offers these towns, and the server refuses any other.
import type { z } from "zod";

import type { position } from "./fields.ts";

/** Every town in Lincoln County, Wyoming. */
export const serviceTowns = [
  "Afton",
  "Alpine",
  "Auburn",
  "Bedford",
  "Cokeville",
  "Diamondville",
  "Etna",
  "Fairview",
  "Freedom",
  "Grover",
  "Kemmerer",
  "La Barge",
  "Opal",
  "Osmond",
  "Smoot",
  "Star Valley Ranch",
  "Thayne",
  "Turnerville",
] as const;

export type ServiceTown = (typeof serviceTowns)[number];

export function isServiceTown(town: string): town is ServiceTown {
  return (serviceTowns as readonly string[]).includes(town);
}

/** A loose box around Lincoln County. It catches a spot in the wrong place. The town list is the real rule. */
const box = { south: 41.5, north: 43.4, west: -111.1, east: -109.9 };

export function isInServiceArea({ latitude, longitude }: z.output<typeof position>): boolean {
  return (
    latitude >= box.south && latitude <= box.north && longitude >= box.west && longitude <= box.east
  );
}
