// One in-memory fixture per caller account. A tap records only its own field.
export const starts = [9, 10, 11] as const;
export const ends = [5, 6, 7, 8] as const;
type Quiet = { on: boolean; start: (typeof starts)[number]; end: (typeof ends)[number] };
export type Alert = "notifyNearby" | "notifyMessages" | "notifyPayouts" | "notifyFavorites";
type Values = Record<Alert, boolean> & { quiet: Quiet };
type Snapshot = Values & {
  revision: number;
  town: string;
  travelRadiusMiles: number;
  savedAt: Date;
};
export type Tap = Alert | "quiet" | Pick<Quiet, "start"> | Pick<Quiet, "end">;
type Request = { field: keyof Values; patch: Partial<Values>; seen: number; immediate: boolean };

export interface Preferences {
  saved: Snapshot;
  current: Snapshot;
  queue: Request[];
  refused: (keyof Values)[];
}

export function fixture(town: string, travelRadiusMiles: number): Preferences {
  const saved: Snapshot = {
    town,
    travelRadiusMiles,
    revision: 0,
    savedAt: new Date(),
    notifyNearby: true,
    notifyMessages: true,
    notifyFavorites: true,
    notifyPayouts: true,
    quiet: { on: false, start: 10, end: 7 },
  };
  return { saved, current: saved, queue: [], refused: [] };
}

export function change(state: Preferences, tap: Tap, offline: boolean): Preferences {
  const { current, queue, saved, refused } = state;
  const field = typeof tap === "string" ? tap : "quiet";
  const hours = typeof tap === "string" ? { on: !current.quiet.on } : tap;
  const patch =
    field === "quiet" ? { quiet: { ...current.quiet, ...hours } } : { [field]: !current[field] };
  const request = { field, patch, seen: saved.revision, immediate: !offline && queue.length === 0 };
  return {
    saved,
    current: { ...current, ...patch },
    queue: [...queue, request],
    refused: refused.filter((key) => key !== field),
  };
}

// Fixture replies arrive in tap order. Request identity also excludes duplicates and old accounts.
export function reconcile(
  state: Preferences,
  request: Request,
  saved: Snapshot,
  result: "accepted" | "skipped" | "refused",
): Preferences {
  if (state.queue[0] !== request || saved.revision < state.saved.revision) return state;
  const queue = state.queue.slice(1);
  // Only a tap sent immediately can retry a conflict, once, against the returned revision.
  if (result === "skipped" && request.immediate) {
    queue.unshift({ ...request, seen: saved.revision, immediate: false });
  }
  const current = queue.reduce((view, next) => ({ ...view, ...next.patch }), saved);
  const failed = result === "refused" && !queue.some((next) => next.field === request.field);
  return {
    saved,
    current,
    queue,
    refused: failed ? [...state.refused, request.field] : state.refused,
  };
}
