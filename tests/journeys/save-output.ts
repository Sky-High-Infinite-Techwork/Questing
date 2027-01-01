import { spawn } from "node:child_process";
import { closeSync, openSync, readFileSync, truncateSync } from "node:fs";

/**
 * Saves everything a program says to a file while something else runs. Call what it gives back to stop the
 * program. That never fails: a program that broke or stopped by itself only leaves less in the file, and a line
 * in the run's log.
 */
export function saveOutput(file: string, program: string, ...words: string[]): () => Promise<void> {
  const saved = openSync(file, "w");
  let running;
  try {
    running = spawn(program, words, { stdio: ["ignore", saved, saved] });
  } finally {
    try {
      closeSync(saved);
    } catch (error) {
      // No stop function will reach our caller if closing the descriptor fails.
      running?.once("error", () => undefined);
      running?.kill("SIGKILL");
      throw error;
    }
  }
  let ending: string | undefined;
  const ended = new Promise<void>((resolve) => {
    running.once("error", () => {
      ending ??= "the log command failed";
      resolve();
    });
    running.once("exit", (status, signal) => {
      ending ??= `it ended with ${String(status ?? signal)}`;
      resolve();
    });
  });
  return async () => {
    if (ending !== undefined) console.error(`${file} stopped too early: ${ending}`);
    running.kill();
    const late = setTimeout(() => running.kill("SIGKILL"), 2000);
    await ended;
    clearTimeout(late);
    try {
      // Only whole lines, because half a sign-in code can't be found to hide.
      truncateSync(file, readFileSync(file).lastIndexOf("\n") + 1);
    } catch {
      console.error("The phone log couldn't be trimmed.");
    }
  };
}
