// Which answers are saved on the phone, so their screens open with no signal. An answer that isn't
// here is never saved. A section adds its own when its plan says so. Never add one that gives a
// private link, a code or a token.
import type { ActionName } from "../actions/contracts";

interface Limits {
  /** How long to keep an answer after it was last opened. */
  readonly days: number;
  /** For all its answers together. Without its own, it shares the usual space with the others. */
  readonly megabytes?: number;
}

const usual: Limits = { days: 30 };

const savedReads = {
  listMyPosts: usual,
  loadFlags: usual,
  loadMyAccount: usual,
  loadMyPost: usual,
  loadMyStanding: usual,
  loadQuest: usual,
} as const satisfies Partial<Record<ActionName, Limits>>;

export const savedLimits: ReadonlyMap<string, Limits> = new Map(Object.entries(savedReads));
