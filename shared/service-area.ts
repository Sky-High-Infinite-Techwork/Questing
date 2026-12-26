// Where Questing is open. The app offers these towns, and the server refuses any other.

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
