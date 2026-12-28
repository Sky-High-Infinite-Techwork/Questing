// What waits on the phone goes out once, in order, and only as the person who made it, through a lost
// signal, a lost answer, a closed app and someone else signing in.
import assert from "node:assert/strict";

import type { PhoneJourney } from "../phone-journey.ts";
import { waitUntil } from "../wait.ts";
import { startOutboxServer } from "./outbox-server.ts";

const quest = (n: number) => `00000000-0000-4000-8000-00000000020${String(n)}`;
const [fence, lawn, gone, roof, shed] = [1, 2, 3, 4, 5].map(quest) as [
  ...[string, string, string, string, string],
];

export const journey: PhoneJourney = async ({ world, relay, openApp, closeApp, ...phone }) => {
  const server = await startOutboxServer(world.databaseUrl);
  const appSays = (...what: string[]) =>
    waitUntil(`the app to say "${what.join('" or "')}"`, 90_000, () => {
      if (server.said.startsWith("failed")) throw new Error(server.said);
      return what.includes(server.said);
    }).catch((error: unknown) => {
      console.error(`What the app said:\n${server.heard.join("\n")}`);
      throw new Error(`The app last said "${server.said}".`, { cause: error });
    });
  const triesFor = (questId: string) => server.tries.filter((one) => one.questId === questId);

  try {
    relay.passTo(server.url);

    // Two for one quest and one for another, saved with no signal. They are there after a restart.
    server.mode = "silent";
    openApp();
    server.signIn("lee");
    server.save(fence, fence, lawn);
    await appSays("lee/waiting,held,waiting");
    closeApp();
    server.appClosed();
    openApp();
    server.signIn("lee");
    await appSays("lee/waiting,held,waiting");
    assert.deepEqual(server.tries, [], "something left the phone with no signal");

    // The signal comes back, and the server's first answers get lost.
    await phone.cutSignal();
    server.mode = "loses answers";
    await phone.bringSignalBack();
    await waitUntil("the first try", 90_000, () => triesFor(fence).length > 0);

    // The app closes before it knows. Afterwards each one was done once, in order.
    closeApp();
    server.appClosed();
    server.mode = "answers";
    openApp();
    server.signIn("lee");
    await appSays("lee/nothing");
    const ranFor = (questId: string) => server.ran.filter((one) => one.questId === questId);
    assert.equal(ranFor(fence).length, 2);
    assert.equal(ranFor(lawn).length, 1);
    const fenceIds = triesFor(fence).map(({ requestId }) => requestId);
    const [first, second] = [...new Set(fenceIds)];
    assert.ok(first && second && new Set(fenceIds).size === 2, "a repeat didn't keep its id");
    assert.ok(fenceIds.length > 2, "the lost one was never asked for again");
    assert.ok(fenceIds.lastIndexOf(first) < fenceIds.indexOf(second), "they were out of order");

    // A refusal holds back only its own quest.
    server.refused.add(gone);
    server.save(gone, gone, roof);
    await appSays("lee/refused,held");
    assert.equal(ranFor(roof).length, 1);

    // Lee's unsent save never goes out while Alex is signed in, and goes as Lee's afterwards.
    server.mode = "silent";
    server.save(shed);
    // The server answered a moment ago, so the phone may try first and be unsure it got there.
    await appSays("lee/refused,held,unsure", "lee/refused,held,waiting");
    server.signIn("admin");
    await appSays("admin/nothing");
    server.mode = "answers";
    server.save(lawn);
    await waitUntil("Alex's save", 90_000, () => ranFor(lawn).length === 2);
    await appSays("admin/nothing");
    assert.deepEqual(triesFor(shed), [], "Lee's save went out while Alex was signed in");
    server.signIn("lee");
    await appSays("lee/refused,held");
    assert.deepEqual(ranFor(shed), [{ by: "lee", questId: shed }]);
    assert.deepEqual(
      server.ran.filter(({ by }) => by === "admin"),
      [{ by: "admin", questId: lawn }],
    );
  } finally {
    await server.stop();
  }
};
