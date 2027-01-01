// Tells app/journey/map-proof.tsx what to show and hears what the map says. Everything else goes on to our
// real server, or is refused when the run wants that.
import { once } from "node:events";
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";

import type { MapAsk, MapSaid, MapSetup } from "../../../app/journey/map-setup.ts";
import { waitUntil } from "../wait.ts";

export async function startProofServer(realServer: string) {
  let ask: MapAsk | undefined;
  let number = 0;
  let done = 0;
  const asked: string[] = [];
  const http = createServer((incoming, reply) => {
    const { url = "/", method = "GET", headers } = incoming;
    const [, , kind, launch, did, words] = url.split("/");
    if (kind === "map" && launch && did && words) {
      if (words !== "hello") {
        server.said = JSON.parse(decodeURIComponent(words)) as MapSaid;
        server.heard += 1;
        done = Math.max(done, Number(did));
      }
      const answer = Number(did) < number ? ask : {};
      reply.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
      reply.end(JSON.stringify(answer));
      return;
    }
    asked.push(url);
    if (server.refuses?.test(url)) {
      reply.writeHead(503).end();
      return;
    }
    const passed = request(new URL(url, realServer), { method, headers }, (answer) => {
      reply.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(reply);
    });
    passed.on("error", () => incoming.socket.destroy());
    incoming.pipe(passed);
  }).listen(0, "127.0.0.1");
  await once(http, "listening");

  const doAsk = async (what: MapAsk) => {
    number += 1;
    ask = { ...what, number };
    await waitUntil("the app to do what the run asked", 90_000, () => done >= number);
    await server.hearAgain();
  };
  const server = {
    said: undefined as MapSaid | undefined,
    heard: 0,
    /** Every address that isn't about this screen, in the order they came. */
    asked,
    /** Addresses like these get a 503. */
    refuses: undefined as RegExp | undefined,
    url: `http://127.0.0.1:${String((http.address() as AddressInfo).port)}`,
    /** Waits until the app says something it found out after now. */
    hearAgain: async () => {
      const before = server.heard;
      await waitUntil("the app to speak again", 30_000, () => server.heard > before + 1);
    },
    show: (show: MapSetup) => doAsk({ show }),
    /** Has the app show this the next time it opens, and not before. */
    keep: (keep: MapSetup) => doAsk({ keep }),
    move: (moves: NonNullable<MapAsk["moves"]>) => doAsk({ moves }),
    /** Forgets the last ask, for an app that is opened again. It counts from zero. */
    appClosed: () => {
      ask = undefined;
      done = 0;
      number = 0;
      server.said = undefined;
    },
    stop: () => {
      http.close();
      http.closeAllConnections();
    },
  };
  return server;
}
