// Small helpers for starting programs and waiting for them.
import { once } from "node:events";
import { type AddressInfo, createServer } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";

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
