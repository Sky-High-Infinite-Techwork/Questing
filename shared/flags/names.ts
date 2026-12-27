// The features that can be switched on and off. Remove a name once its feature stays on for good.
export const flagNames = ["video"] as const;

export type FlagName = (typeof flagNames)[number];
