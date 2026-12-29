// The empty places on quest details that later sections fill. An empty place shows nothing.
// To fill one, put your part here in place of `empty`, in a small PR of your own.
import type { loadQuest } from "@questing/shared/actions/posting";
import type { ReactNode } from "react";
import type { z } from "zod";

export type Quest = z.output<typeof loadQuest.output>;
type Place = (props: { quest: Quest }) => ReactNode;

const empty: Place = () => null;

export const places = {
  /** map-and-search: the bookmark, first at the right of the top bar. Use `GlassButton`. */
  Save: empty,
  /** safety: next in the top bar. */
  Safety: empty,
  /** disputes-and-admin: last in the top bar. */
  Report: empty,
  /** disputes-and-admin: "Report this job", under everything else. */
  ReportLine: empty,
  /** chat: at the right of the poster's card. */
  Message: empty,
  /** live-work: under the poster's card, for arrival times and directions. */
  Arrival: empty,
  /** hiring: "I have one", on a tool the worker brings, once Questing knows a worker's own tools. */
  ToolAnswer: (() => null) as (props: { quest: Quest; tool: string }) => ReactNode,
};

/**
 * hiring, then live-work: the buttons held at the foot of the screen, such as Apply or Open live
 * quest. Give an element that holds them, or null when this quest has none.
 */
export const buttonsFor: (quest: Quest) => ReactNode = () => null;
