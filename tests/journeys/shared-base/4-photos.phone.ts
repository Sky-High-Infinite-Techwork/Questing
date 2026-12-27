// Photos lose where they were taken on the phone itself, arrive once through a lost signal and a
// closed app, and open only for the right people, with no signal too.
import assert from "node:assert/strict";

import { withoutHiddenDetails } from "@questing/shared/photo";

import type { PhoneJourney } from "../phone-journey.ts";
import { quests } from "../seed/world.ts";
import { waitUntil } from "../wait.ts";
import { startOutboxServer } from "./outbox-server.ts";

export const journey: PhoneJourney = async ({ world, relay, openApp, closeApp, ...phone }) => {
  const server = await startOutboxServer(world.databaseUrl);
  const appSays = (what: string) =>
    waitUntil(`the app to say "${what}"`, 180_000, () => {
      if (server.said.startsWith("failed")) throw new Error(server.said);
      return server.said === what;
    }).catch((error: unknown) => {
      console.error(`What the app said:\n${server.heard.join("\n")}`);
      throw new Error(`The app last said "${server.said}".`, { cause: error });
    });
  const restart = () => {
    closeApp();
    server.appClosed();
    openApp();
  };

  try {
    relay.passTo(server.url);

    // A photo and then a save for the same quest, with no signal. Both are there after a restart.
    server.mode = "silent";
    openApp();
    server.signIn("pat");
    server.sendPhoto("sideways.jpg");
    server.save(quests.paid);
    await appSays("pat/waiting,held");
    restart();
    server.signIn("pat");
    await appSays("pat/waiting,held");
    assert.equal(server.fileTries, 0, "a photo left the phone with no signal");

    // The signal comes back, the photo stops halfway once, and the answer about it gets lost once.
    await phone.cutSignal();
    server.mode = "answers";
    server.cutsNextFile = true;
    server.losesNext.add("addProof");
    await phone.bringSignalBack();
    await appSays("pat/nothing");
    assert.equal(server.cutsNextFile, false, "the photo never stopped halfway");
    assert.equal(server.losesNext.size, 0, "no answer got lost");
    assert.deepEqual(
      server.ran.map(({ questId }) => questId),
      ["a photo", quests.paid],
    );

    // A screenshot, and a photo the way an iPhone saves it, become ordinary photos too.
    server.sendPhoto("screenshot.png");
    server.sendPhoto("iphone.heic");
    await waitUntil("both photos", 90_000, () => server.ran.length === 4);
    await appSays("pat/nothing");
    const { photos, usedIds } = await server.stored();
    assert.equal(usedIds.length, 3);
    // The first was 3,000 by 2,000 and lay on its side.
    assert.deepEqual(photos.map(sizeOf), [
      [1707, 2560],
      [300, 600],
      [640, 480],
    ]);
    for (const photo of photos) {
      assert.equal(withoutHiddenDetails(photo)?.length, photo.length, "something is hidden in it");
    }

    // Sam may see it, and still can after a restart with no signal. Lee, a third person, can't.
    const [sent = ""] = usedIds;
    const ready = `ready ${String(photos[0]?.length)}`;
    server.signIn("sam");
    server.openPhoto(sent);
    await appSays(`sam/nothing/${ready}`);
    server.signIn("lee");
    server.openPhoto(sent);
    await appSays("lee/nothing/gone");
    server.mode = "silent";
    restart();
    server.signIn("sam");
    server.openPhoto(sent);
    await appSays(`sam/nothing/${ready}`);
    server.signIn("lee");
    server.openPhoto(sent);
    await appSays("lee/nothing/failed");
    // Pat's own photo never had to come back from the server.
    server.signIn("pat");
    server.openPhoto(sent);
    await appSays(`pat/nothing/${ready}`);
  } finally {
    await server.stop();
  }
};

/** How wide and high a JPEG is, from the part of the file that says so. */
function sizeOf(photo: Uint8Array): [number, number] {
  const view = new DataView(photo.buffer, photo.byteOffset, photo.length);
  let at = 2;
  while (![0xffc0, 0xffc1, 0xffc2].includes(view.getUint16(at))) at += 2 + view.getUint16(at + 2);
  return [view.getUint16(at + 7), view.getUint16(at + 5)];
}
