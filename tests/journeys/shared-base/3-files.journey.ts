// Sends files to the real built server, over real connections: whole, cut off halfway and too big.
import assert from "node:assert/strict";
import { request } from "node:http";

import { connectDatabase } from "../../../server/prisma/client.ts";
import { standInFiles } from "../../../server/src/services/files/stand-in.ts";
import { serverJourney } from "../server-journey.ts";

const megabyte = 1024 * 1024;

await serverJourney("a file arrives whole or not at all", async ({ serverUrl, databaseUrl }) => {
  const db = connectDatabase(databaseUrl);
  try {
    // Until accounts is in, nobody can sign in to ask for a link, so this makes its own.
    const store = standInFiles({ db, clock: () => new Date(), publicUrl: serverUrl });
    const endsAt = new Date(Date.now() + 60_000);
    const { url, headers } = await store.linkToSend("photo", "image/jpeg", endsAt);
    const put = async (body: Uint8Array<ArrayBuffer>) =>
      (await fetch(url, { method: "PUT", headers, body })).status;
    const photo = new Uint8Array(25 * megabyte).map((_, index) => index % 251);

    const half = request(url, {
      method: "PUT",
      headers: { ...headers, "Content-Length": photo.length },
    });
    half.on("error", () => undefined);
    half.write(photo.subarray(0, photo.length / 2), () => half.destroy());
    await new Promise((resolve) => half.on("close", resolve));
    assert.equal(await store.read("photo"), null);

    // A server may stop listening before it has the whole of a file that is too big.
    const tooBig = await put(new Uint8Array(25 * megabyte + 1)).catch(() => 413);
    assert.equal(tooBig, 413);
    assert.equal(await store.read("photo"), null);

    assert.equal(await put(photo), 200);
    assert.equal(await put(photo), 412);
    const opened = await fetch(await store.linkToOpen("photo", endsAt, "other"));
    assert.equal(opened.headers.get("content-type"), "image/jpeg");
    assert.ok(Buffer.from(await opened.arrayBuffer()).equals(photo));
    assert.equal((await fetch(url)).status, 403);
  } finally {
    await db.$disconnect();
  }
});
