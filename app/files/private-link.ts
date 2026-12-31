// The links to the private store. Whoever has one can use it, so it goes only to our own server, and
// over https.

/**
 * The link to use, or null when this app may not. Only ever use what this gives back, so the phone
 * goes to the place that was checked, however the link was written.
 *
 * The only store so far is the test site's, which is part of our server. A store with an address of
 * its own must be added here first, or no photo opens or sends.
 *
 * Plain http is only for a store on this same machine, as in the simulated phone run. No build that
 * talks to a real server ever uses one.
 */
export function checkedLink(link: string, serverUrl: string): string | null {
  const { href, protocol, host, hostname } = new URL(link);
  const server = new URL(serverUrl);
  if (protocol !== server.protocol || host !== server.host) return null;
  return protocol === "https:" || (protocol === "http:" && hostname === "localhost") ? href : null;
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
