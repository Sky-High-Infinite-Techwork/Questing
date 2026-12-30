// Lets the taps tell this program that a number's box was already left, before the taps left it (issue 573).
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

interface LeftBoxes {
  /** What the taps ask for each box. The relay can't take this, because it is closed when there is no signal. */
  readonly url: string;
  /** When they asked, in seconds since midnight, by the same clock as the simulated iPhone's log. */
  readonly leftAt: readonly number[];
  readonly stop: () => void;
}

/**
 * The taps say it themselves, so no log of Maestro's has to be whole for it to be known. If they can't reach
 * this, Maestro stops with an error and the taps fail.
 */
export async function listenForLeftBoxes(): Promise<LeftBoxes> {
  const leftAt: number[] = [];
  const server = createServer((_, reply) => {
    const now = new Date();
    leftAt.push(
      now.getHours() * 3600 +
        now.getMinutes() * 60 +
        now.getSeconds() +
        now.getMilliseconds() / 1000,
    );
    reply.writeHead(204).end();
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    url: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/box-left`,
    leftAt,
    stop: () => {
      server.close();
      server.closeAllConnections();
    },
  };
}
