// The links to the private store. Whoever has one can use it, so it goes over https only.

/**
 * The link to use, or null when this app may not. Only ever use what this gives back, so the phone
 * goes to the place that was checked, however the link was written.
 *
 * Plain http is only for a store on this same machine, as in the simulated phone run. No build that
 * talks to a real server ever uses one.
 */
export function checkedLink(link: string, serverUrl: string): string | null {
  const { href, protocol, hostname } = new URL(link);
  if (protocol === "https:") return href;
  const isHere = hostname === "localhost" && new URL(serverUrl).hostname === "localhost";
  return protocol === "http:" && isHere ? href : null;
}

/** A photo can take minutes on a weak signal, so only one that stands still for this long is stopped. */
const LONGEST_STILL = 60_000;

/** Runs a transfer that stops when nothing moves any more, or when `stop` says so. Null when it stopped. */
export async function transfer<Result>(
  start: (options: { signal: AbortSignal; onProgress: () => void }) => Promise<Result>,
  stop: AbortSignal,
): Promise<Result | null> {
  if (stop.aborted) return null;
  const ending = new AbortController();
  const end = () => {
    ending.abort();
  };
  let still = setTimeout(end, LONGEST_STILL);
  const onProgress = () => {
    clearTimeout(still);
    still = setTimeout(end, LONGEST_STILL);
  };
  stop.addEventListener("abort", end);
  try {
    return await start({ signal: ending.signal, onProgress });
  } catch {
    return null;
  } finally {
    clearTimeout(still);
    stop.removeEventListener("abort", end);
  }
}
