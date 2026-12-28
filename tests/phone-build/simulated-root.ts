import { setTimeout as wait } from "node:timers/promises";

type Adb = (...words: string[]) => string;
const wordsOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Turns on root, the right to look inside any app's folder. Only a simulated phone allows it.
 *
 * `adb root` makes the phone's adb service stop and start again, and its answer races with that
 * stop. When the stop wins, adb says "unable to connect for root: closed" although root is on
 * (121 of 2,646 tries, pull request 377). So the answer isn't the proof. The phone's own user
 * number is: 0 means root.
 */
export async function turnOnRoot(adb: Adb, latestMs = 60_000, betweenMs = 500) {
  let answer: string;
  try {
    answer = adb("root");
  } catch (error) {
    answer = wordsOf(error);
    if (!answer.includes("unable to connect for root: closed")) throw error;
  }
  const latest = Date.now() + latestMs;
  for (;;) {
    let user: string;
    try {
      user = adb("shell", "id", "-u").trim();
    } catch (error) {
      user = wordsOf(error); // The phone is away for a moment while its service starts again.
    }
    if (user === "0") return;
    if (Date.now() >= latest) {
      throw new Error(`The phone didn't turn on root. adb said: ${answer}. Its user: ${user}`);
    }
    await wait(betweenMs);
  }
}
