import type { QuestDetails } from "@questing/shared/actions/posting";

/** What the worker must show, one line for each. */
export const proofWords = ({ photos, video, note }: QuestDetails["proof"]): string[] => [
  ...(photos ? ["Before + after photos"] : []),
  ...(video ? ["Video walkthrough"] : []),
  ...(note ? ["Written note"] : []),
];
