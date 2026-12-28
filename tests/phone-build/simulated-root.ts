import { setTimeout as wait } from "node:timers/promises";

/** Runs one adb command, and gives up on it after `timeout` milliseconds. */
type Adb = (words: string[], timeout: number) => string;
const wordsOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Turns on root, the right to look inside any app's folder. Only a simulated phone allows it.
 *
 * `adb root` makes the phone's adb service stop and start again, and its answer races with that
 * stop. When the stop wins, adb says "unable to connect for root: closed" although root is on
 * (121 of 2,646 tries, pull request 377). So the answer isn't the proof. The phone's own user
 * number is: 0 means root.
 *
 * One deadline covers it all. adb blocks this program, so each command gets only the time that is
 * left, and an answer that comes after the deadline doesn't count.
 */
export async function turnOnRoot(
  adb: Adb,
  limit = 60_000,
  now = Date.now,
  pause: (ms: number) => Promise<unknown> = wait,
) {
  const deadline = now() + limit;
  const ask = (...words: string[]) => adb(words, Math.max(1, deadline - now()));
  let answer: string;
  try {
    answer = ask("root");
  } catch (error) {
    answer = wordsOf(error);
    if (!answer.includes("unable to connect for root: closed")) throw error;
  }
  let user = "not asked, no time was left";
  while (now() < deadline) {
    try {
      user = ask("shell", "id", "-u").trim();
    } catch (error) {
      user = wordsOf(error); // The phone is away for a moment while its service starts again.
    }
    if (user === "0" && now() < deadline) return;
    await pause(Math.min(500, Math.max(0, deadline - now())));
  }
  throw new Error(
    `The phone didn't turn on root in ${String(limit / 1000)} seconds. ` +
      `adb said: ${answer}. Its user: ${user}`,
  );
}
