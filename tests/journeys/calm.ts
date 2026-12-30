// Waits until this machine has less to do.
import { loadavg } from "node:os";
import { setTimeout as pause } from "node:timers/promises";

/**
 * Waits until the machine's load is under 12, and gives the seconds that took. After 5 minutes it goes on
 * anyway, because the journeys' own checks decide.
 */
export async function waitForCalm({
  load = () => loadavg()[0] ?? 0,
  every = 10_000,
  longest = 300_000,
} = {}): Promise<number> {
  const start = performance.now();
  while (load() >= 12 && performance.now() - start < longest) await pause(every);
  return Math.round((performance.now() - start) / 1000);
}
