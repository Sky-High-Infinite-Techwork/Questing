// Tells whether the server can be reached, before anything leaves the phone. A phone may say it has a
// network when nothing gets through. A failed send can't tell "it never left" from "the answer got
// lost", so this asks first, and a thing made with no signal stays one the person can still change.
const LONGEST_WAIT = 10_000;
/** An answer this recent is proof enough, so a run of sends asks once. */
const STAYS_TRUE = 30_000;

export interface Signal {
  readonly isThere: () => Promise<boolean>;
  /** The server answered something else just now. */
  readonly found: () => void;
  /** Something was sent, and no answer came. */
  readonly lost: () => void;
}

export function createSignal(serverUrl: string): Signal {
  let answeredAt = -Infinity;
  let asking: Promise<boolean> | null = null;

  async function ask(): Promise<boolean> {
    const isThere = await answers(serverUrl);
    if (isThere) answeredAt = Date.now();
    return isThere;
  }

  return {
    isThere: () => {
      const age = Date.now() - answeredAt;
      if (age >= 0 && age < STAYS_TRUE) return Promise.resolve(true);
      asking ??= ask().finally(() => {
        asking = null;
      });
      return asking;
    },
    found: () => {
      answeredAt = Date.now();
    },
    lost: () => {
      answeredAt = -Infinity;
    },
  };
}

/** Only our own server's answer counts. A hotel's sign-in page answers everything. */
async function answers(serverUrl: string): Promise<boolean> {
  const timer = new AbortController();
  const timeout = setTimeout(() => {
    timer.abort();
  }, LONGEST_WAIT);
  try {
    const response = await fetch(`${serverUrl}/build`, { signal: timer.signal });
    const said: unknown = await response.json();
    return typeof said === "object" && said !== null && "commit" in said;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}
