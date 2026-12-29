// Small helpers for starting programs and waiting for them.
import { once } from "node:events";
import { type AddressInfo, createServer } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";

/**
 * A port that is free now. Nothing holds it, so another program can take it first. Use it only where the
 * start fails when the port is taken. A server that can pick its own port is better: see built-server.ts.
 */
export async function freePort(): Promise<number> {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, "close");
  return port;
}

/** Asks again until the answer is yes. An error from the question ends the wait at once. */
export async function waitUntil(
  what: string,
  limitMs: number,
  isReady: () => boolean | Promise<boolean>,
): Promise<void> {
  const end = Date.now() + limitMs;
  while (!(await isReady())) {
    if (Date.now() > end) {
      throw new Error(
        `Waited ${String(limitMs / 1000)} seconds for ${what}, and it didn't happen.`,
      );
    }
    await sleep(100);
  }
}
