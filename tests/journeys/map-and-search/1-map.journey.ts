// Asks the real built server for the map, with addresses written the way a phone writes them.
import assert from "node:assert/strict";
import { request } from "node:http";

import { tileAt } from "../../../server/maps/area-file.ts";
import { serverJourney } from "../server-journey.ts";

await serverJourney("the map comes from our own server", async ({ serverUrl, serverLog }) => {
  /** Sends the address as it is. `fetch` would tidy up any `..` first. */
  const statusOf = (path: string) =>
    new Promise<number | undefined>((resolve, reject) => {
      request(serverUrl, { path }, (answer) => {
        answer.resume();
        resolve(answer.statusCode);
      })
        .on("error", reject)
        .end();
    });

  const area = (await (await fetch(`${serverUrl}/map/area.json`)).json()) as { tiles: string[] };
  assert.match(area.tiles[0] ?? "", /^http:\/\/localhost:\d+\/map\/\{z\}\/\{x\}\/\{y\}\.mvt$/);

  for (const look of ["light", "dark"]) {
    const style = await fetch(`${serverUrl}/map/styles/${look}.json`);
    assert.equal(style.status, 200);
    assert.match(await style.text(), /"http:\/\/localhost:\d+\/map\/area\.json"/);
  }

  const { x, y } = tileAt(-110.931, 42.725, 15);
  const tile = await fetch(`${serverUrl}/map/15/${String(x)}/${String(y)}.mvt`);
  assert.equal(tile.status, 200);
  assert.equal(tile.headers.get("cache-control"), "public, max-age=86400");
  assert.equal(tile.headers.get("set-cookie"), null);
  const etag = tile.headers.get("etag") ?? "";
  // The file keeps tiles packed. A phone that got one packed, without being told, couldn't draw it.
  const [firstByte] = new Uint8Array(await tile.arrayBuffer());
  const startOfLayer = 0x1a;
  assert.equal(firstByte, startOfLayer);
  const again = await fetch(tile.url, { headers: { "If-None-Match": etag } });
  assert.equal(again.status, 304);

  assert.equal(await statusOf("/map/15/0/0.mvt"), 204);
  assert.equal(await statusOf("/map/fonts/Noto%20Sans%20Regular/0-255.pbf"), 200);
  assert.equal(await statusOf("/map/sprites/light@2x.png"), 200);
  assert.equal(await statusOf("/map/sprites/light%402x.png"), 200);
  for (const wayOut of ["..", "%2e%2e", "%2e%2e%2f..", "..%5c.."]) {
    const status = await statusOf(`/map/fonts/${wayOut}/area.build.json`);
    assert.ok(
      status !== undefined && status >= 300 && status < 500,
      `${wayOut}: ${String(status)}`,
    );
  }
  assert.ok(!serverLog().includes(String(x)), "The log must not say where someone looked.");
});
