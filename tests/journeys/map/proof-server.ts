// Tells app/journey/map-proof.tsx what to show and hears what the map says. It also serves one made-up map
// picture, so the run can see what the phone keeps of it with no signal.
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { deflateSync } from "node:zlib";

import type { MapSetup } from "../../../app/journey/map-setup.ts";
import { waitUntil } from "../wait.ts";

export interface Said {
  readonly state: "starting" | "started" | "can't start";
  readonly opened: string;
  /** Words instead when the map couldn't answer. */
  readonly view?:
    | string
    | {
        readonly lat: number;
        readonly lng: number;
        readonly zoom: number;
        readonly turn: number;
        readonly tilt: number;
      };
}

type Moves = readonly { lat: number; lng: number; zoom: number; ms: number }[];

/** A PNG of one color. The sums are PNG's own check at the end of each part. */
function plainPng(size: number, [r, g, b]: readonly [number, number, number]): Buffer {
  const sum = (bytes: Buffer) => {
    let c = 0xffffffff;
    for (const byte of bytes) {
      c ^= byte;
      for (let i = 0; i < 8; i += 1) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const part = (name: string, content: Buffer) => {
    const named = Buffer.concat([Buffer.from(name, "latin1"), content]);
    const [length, check] = [Buffer.alloc(4), Buffer.alloc(4)];
    length.writeUInt32BE(content.length);
    check.writeUInt32BE(sum(named));
    return Buffer.concat([length, named, check]);
  };
  const about = Buffer.alloc(13);
  about.writeUInt32BE(size, 0);
  about.writeUInt32BE(size, 4);
  about.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(size * 3, Buffer.from([r, g, b]))]);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    part("IHDR", about),
    part("IDAT", deflateSync(Buffer.concat(Array.from({ length: size }, () => row)))),
    part("IEND", Buffer.alloc(0)),
  ]);
}

export async function startProofServer(publicUrl: string) {
  let ask: { number: number; show?: MapSetup; moves?: Moves } | undefined;
  let number = 0;
  let done = 0;
  const tiles: string[] = [];
  const tile = plainPng(256, [255, 160, 0]);
  const http = createServer(({ url = "/" }, reply) => {
    const [, , kind, launch, did, words] = url.split("/");
    const send = (type: string, body: string | Buffer) =>
      reply.writeHead(200, { "content-type": type, "cache-control": "max-age=86400" }).end(body);
    if (url === "/journey/map-style.json") {
      const tileUrls = [`${publicUrl}/journey/map-tile/{z}/{x}/{y}.png`];
      const sources = { orange: { type: "raster", tiles: tileUrls, tileSize: 256, maxzoom: 14 } };
      const layers = [
        { id: "back", type: "background", paint: { "background-color": "#d0dce8" } },
        { id: "orange", type: "raster", source: "orange", paint: { "raster-fade-duration": 0 } },
      ];
      send("application/json", JSON.stringify({ version: 8, sources, layers }));
    } else if (url === "/journey/map-letters.pbf") {
      send("application/x-protobuf", readFileSync(new URL("letters.pbf", import.meta.url)));
    } else if (kind === "map-tile") {
      tiles.push(url);
      send("image/png", tile);
    } else if (kind === "map" && launch && words) {
      if (words !== "hello") {
        server.said = JSON.parse(decodeURIComponent(words)) as Said;
        server.heard += 1;
        done = Math.max(done, Number(did));
      }
      const answer = ask && Number(did) < ask.number ? ask : {};
      reply.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
      reply.end(JSON.stringify(answer));
    } else reply.writeHead(404).end();
  }).listen(0, "127.0.0.1");
  await once(http, "listening");

  const doAsk = async (what: { show?: MapSetup; moves?: Moves }) => {
    number += 1;
    ask = { ...what, number };
    await waitUntil("the app to do what the run asked", 90_000, () => done >= number);
    const before = server.heard;
    await waitUntil("the app to speak again", 30_000, () => server.heard > before);
  };
  const server = {
    said: undefined as Said | undefined,
    heard: 0,
    tiles,
    styleUrl: `${publicUrl}/journey/map-style.json`,
    url: `http://127.0.0.1:${String((http.address() as AddressInfo).port)}`,
    show: (show: MapSetup) => doAsk({ show }),
    move: (moves: Moves) => doAsk({ moves }),
    /** Forget the last ask, for an app that is opened again. It counts from zero. */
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
