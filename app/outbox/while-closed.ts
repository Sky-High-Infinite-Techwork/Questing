// Lets the phone wake the app now and then, to send what waits while the app is closed. It is a
// bonus: the phone decides when, and may never do it. No words in the app may promise it.
import { BackgroundTaskResult, registerTaskAsync, unregisterTaskAsync } from "expo-background-task";
import { defineTask, isTaskRegisteredAsync } from "expo-task-manager";

import { createInOrder } from "../store/in-order";
import type { Outbox } from "./outbox";
import { canSendMore, sendAll } from "./send-all";

const wakeUps = "send-what-waits";
/** In minutes, and the shortest a phone allows. */
const SOONEST = 15;

const inOrder = createInOrder();

/**
 * Call it in the file the app starts from, because the phone can wake the app without any screens.
 * `findOutbox` gives the signed-in person's outbox: the one already open, or one it opens. Null when
 * nobody is signed in.
 */
export function setUpWakeUps(findOutbox: () => Promise<Outbox | null>): void {
  defineTask(wakeUps, async () => {
    try {
      const outbox = await findOutbox();
      if (outbox) await sendAll(outbox);
      await setWakeUps(outbox !== null && canSendMore(outbox));
      return BackgroundTaskResult.Success;
    } catch {
      return BackgroundTaskResult.Failed; // Everything is still on the phone for next time.
    }
  });
}

/** Asks for wake-ups only while something waits, to spare the battery. Returns how to stop. */
export function wakeWhileWaiting(outbox: Outbox): () => void {
  let isWanted: boolean | undefined;
  const check = () => {
    const isWaiting = canSendMore(outbox);
    if (isWaiting === isWanted) return;
    isWanted = isWaiting;
    void setWakeUps(isWaiting);
  };
  check();
  return outbox.subscribe(check);
}

function setWakeUps(isWanted: boolean): Promise<void> {
  return inOrder(async () => {
    try {
      if ((await isTaskRegisteredAsync(wakeUps)) === isWanted) return;
      if (isWanted) await registerTaskAsync(wakeUps, { minimumInterval: SOONEST });
      else await unregisterTaskAsync(wakeUps);
    } catch {
      // This phone doesn't allow it, or the person turned it off. The app sends when it is open.
    }
  });
}
