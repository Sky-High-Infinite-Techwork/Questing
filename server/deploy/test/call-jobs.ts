// Calls the server's own address for timed work, POST /jobs/run, again and again while it is awake.
import { setTimeout as sleep } from "node:timers/promises";

interface Times {
  /** From one call to the next. */
  readonly everyMs: number;
  /** Before trying again, while the server is still starting. */
  readonly startingMs: number;
}

/** The first call comes as soon as the server answers, so work that waited while it slept runs then. */
export async function callJobs(
  serverUrl: string,
  jobsKey: string,
  { everyMs, startingMs }: Times = { everyMs: 60_000, startingMs: 500 },
): Promise<never> {
  let hasAnswered = false;
  for (;;) {
    const startedAt = Date.now();
    try {
      const { status } = await fetch(`${serverUrl}/jobs/run`, {
        method: "POST",
        headers: { Authorization: `Bearer ${jobsKey}` },
        signal: AbortSignal.timeout(everyMs),
      });
      hasAnswered = true;
      if (status !== 204) console.error(`The call for timed work got ${String(status)}.`);
    } catch (error) {
      if (hasAnswered) console.error(`The call for timed work got no answer. ${String(error)}`);
    }
    const waitMs = hasAnswered ? everyMs : startingMs;
    // Waiting for the next call never keeps the program running once the server has stopped.
    await sleep(Math.max(0, startedAt + waitMs - Date.now()), undefined, { ref: false });
  }
}
