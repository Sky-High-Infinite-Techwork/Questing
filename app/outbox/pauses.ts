// How long to wait after a try that didn't work: a little at first, then longer each time.
const pauses = [5, 15, 30, 60, 120, 300].map((seconds) => seconds * 1000);

export interface Pause {
  readonly tries: number;
  readonly until: number;
}

/** Several that fail together count as one try. The last pause repeats. */
export function longer(before: Pause | null): Pause {
  const now = Date.now();
  if (before && before.until > now) return before;
  const tries = before ? before.tries + 1 : 0;
  return { tries, until: now + (pauses[tries] ?? pauses.at(-1) ?? 0) };
}
