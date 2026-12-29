// Watches the simulated iPhone while Maestro starts on it for the first time. Now and then the phone never
// says which apps are open, and Maestro loses it before the first tap (issue 373). By the time that has
// failed the reason is gone, so this looks while the answer is still missing. It only writes down what it
// sees. It never waits for the phone, starts anything again or changes how the taps end.
import { execFile } from "node:child_process";
import { appendFileSync, globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { promisify } from "node:util";

const execute = promisify(execFile);

/** What `watchFirstStart` wrote, inside the folder of the taps. */
export const firstStartFile = "first-start.txt";

export interface FirstStart {
  /** Stops watching. Says in one line how the first lookup went. */
  readonly stop: () => Promise<string>;
  /** Adds what the home screen itself logged. Only worth its time after a failure. */
  readonly addPhoneLog: () => Promise<void>;
}

/** Runs one command and gives what it printed, or why it couldn't. */
export type Ask = (program: string, ...words: string[]) => Promise<string>;

const ask: Ask = async (program, ...words) => {
  try {
    const options = { maxBuffer: 100_000_000, timeout: 120_000 };
    return (await execute(program, words, options)).stdout;
  } catch (error) {
    return `${program} gave no answer: ${String(error).split("\n")[0] ?? ""}`;
  }
};

/** Maestro's helper writes these on the phone just before it asks which apps are open, and just after. */
const asking = "Getting device orientation";
const answered = /Device orientation is|Detected running apps/;

/** The Mac's load, its busiest programs, and the home screen, which is the one that has to answer. */
function machine(load: string, programs: string): { board: string | undefined; lines: string[] } {
  const all = programs.split("\n").filter((line) => line.trim() !== "");
  const board = all.find((line) => line.endsWith("/SpringBoard"));
  return {
    board: board?.trim().split(/\s+/)[0],
    lines: [
      `load ${load.trim()}`,
      `home screen: ${board?.trim() ?? "not running"}`,
      "busiest (process id, processor %, state, name):",
      ...all.slice(0, 10).map((line) => line.slice(0, 150)),
    ],
  };
}

/** What the program's main thread was doing. The rest of a sample is thousands of lines. */
function mainThread(sample: string): string[] {
  const lines = sample.split("\n");
  const start = lines.findIndex((line) => line.includes("com.apple.main-thread"));
  if (start < 0) return [`no main thread in the sample: ${sample.trim().slice(0, 300)}`];
  const after = lines.slice(start + 1);
  const end = after.findIndex((line) => /^ {4}\d+ Thread_|^\s*$/.test(line));
  return [lines[start] ?? "", ...after.slice(0, end < 0 ? undefined : end)]
    .slice(0, 70)
    .map((line) => line.slice(0, 210));
}

export function watchFirstStart(
  device: string,
  folder: string,
  // The first look comes after most answers do, so a healthy start is hardly touched.
  { run = ask, firstLook = 10_000, nextLook = 15_000, check = 500 } = {},
): FirstStart {
  const file = join(folder, firstStartFile);
  const write = (...lines: string[]) => {
    appendFileSync(file, `${lines.join("\n")}\n`);
  };
  const stopping = new AbortController();
  /** Everything Maestro's helper has said so far. */
  const helper = () =>
    globSync("**/xctest_runner*.log", { cwd: folder })
      .map((name) => readFileSync(join(folder, name), "utf8"))
      .join("\n");
  const rest = () => pause(check, undefined, { signal: stopping.signal }).catch(() => undefined);

  const look = async (waited: number) => {
    const [load, programs] = await Promise.all([
      run("sysctl", "-n", "vm.loadavg"),
      run("ps", "-A", "-r", "-o", "pid=,pcpu=,state=,comm="),
    ]);
    const { board, lines } = machine(load, programs);
    write(
      `\n${new Date().toISOString()} no answer yet after ${String(Math.round(waited / 1000))} s`,
      ...lines,
    );
    if (board === undefined) return;
    write(...mainThread(await run("sudo", "-n", "sample", board, "2", "-mayDie")));
  };

  const watch = async (): Promise<string> => {
    while (!helper().includes(asking)) {
      if (stopping.signal.aborted) return "Maestro never asked the iPhone which apps are open.";
      await rest();
    }
    const since = Date.now();
    let next = firstLook;
    for (;;) {
      const waited = Date.now() - since;
      const seconds = `${String(Math.round(waited / 1000))} s`;
      const said = helper();
      if (said.includes("Failed to get list of active applications"))
        return `The iPhone never said which apps are open. Maestro gave up after about ${seconds} (issue 373).`;
      if (answered.test(said)) return `The iPhone said which apps are open after about ${seconds}.`;
      if (stopping.signal.aborted)
        return `Maestro stopped after about ${seconds}, before the iPhone said which apps are open.`;
      if (waited >= next) {
        await look(waited);
        next = Date.now() - since + nextLook;
      }
      await rest();
    }
  };
  // Watching must never be what fails a run.
  const watching = watch().catch(
    (error: unknown) => `Watching the first start failed: ${String(error)}`,
  );

  return {
    stop: async () => {
      stopping.abort();
      const ending = await watching;
      write(`\n${ending}`);
      return ending;
    },
    addPhoneLog: async () => {
      const about =
        'process == "SpringBoard" AND (messageType == error OR messageType == fault OR subsystem CONTAINS[c] "accessibility" OR eventMessage CONTAINS[c] "hang" OR eventMessage CONTAINS[c] "watchdog")';
      const words = ["log", "show", "--last", "6m", "--style", "compact", "--predicate", about];
      const log = await run("xcrun", "simctl", "spawn", device, ...words);
      const lines = log.trimEnd().split("\n").slice(-150);
      write("\nwhat the home screen logged", ...lines.map((line) => line.slice(0, 260)));
    },
  };
}
