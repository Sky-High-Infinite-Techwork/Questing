// Waits for a built server that was told to pick its own port, and finds out which one it got.
import type { ChildProcessWithoutNullStreams } from "node:child_process";

import { waitUntil } from "./wait.ts";

/** Given as the port, this lets the server take a free one. No other program can get in between. */
export const anyPort = "0";

export interface BuiltServer {
  readonly url: string;
  /** What the server has printed so far. */
  readonly log: () => string;
}

/**
 * Resolves once `server` answers. The address comes from what this server printed after it got its port,
 * so an answer can't come from another run's server. One that stops first is an error, with its reason.
 */
export async function whenAnswering(
  name: string,
  server: ChildProcessWithoutNullStreams,
  healthPath: string,
): Promise<BuiltServer> {
  let log = "";
  for (const output of [server.stdout, server.stderr]) {
    output.on("data", (text: Buffer) => (log += text.toString()));
  }
  let hasStopped = false;
  // "close" comes after the last of what it printed, so the reason is always there.
  server.once("close", () => (hasStopped = true));
  let url = "";
  await waitUntil("it to answer", 60_000, async () => {
    if (hasStopped) throw new Error("It stopped.");
    const port = /- Local: +http:\/\/\S+:(\d+)\n/.exec(log)?.[1];
    if (port === undefined) return false;
    url = `http://127.0.0.1:${port}`;
    // A server can take the connection and never answer, so no single try may outlast the wait.
    return fetch(url + healthPath, { signal: AbortSignal.timeout(5000) }).then(
      ({ ok }) => ok,
      () => false,
    );
  }).catch((cause: unknown) => {
    throw new Error(`${name} didn't start. ${String(cause)}\n${log}`, { cause });
  });
  return { url, log: () => log };
}
