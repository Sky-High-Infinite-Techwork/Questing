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
    const options = { maxBuffer: 100_000_000, timeout: 90_000, killSignal: "SIGKILL" } as const;
    return (await execute(program, words, options)).stdout;
  } catch (error) {
    return `${program} gave no answer: ${String(error).split("\n")[0] ?? ""}`;
  }
};

/** Maestro's helper writes these on the phone just before it asks which apps are open, and just after. */
const asking = "Getting device orientation";
const answered = /Device orientation is|Detected running apps/;
const gaveUp = "Failed to get list of active applications";

/** When the helper wrote its first line with these words, by its own clock. */
function timeOf(words: string, said: string): number | undefined {
  const line = said.split("\n").find((each) => each.includes(words)) ?? "";
  const [, day, time] = /^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d\.\d{3})\d*\+0000 /.exec(line) ?? [];
  return day === undefined ? undefined : Date.parse(`${day}T${time ?? ""}Z`);
}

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

/** What the program's main thread was doing, and when. The rest of a report is hundreds of lines. */
function mainThread(report: string): string[] {
  const lines = report.split("\n");
  const start = lines.findIndex((line) => line.includes("com.apple.main-thread"));
  if (start < 0) return [`no main thread in the report: ${report.trim().slice(0, 300)}`];
  const thread = lines.slice(start);
  const end = thread.findIndex((line) => line.trim() === "");
  return [
    lines.find((line) => line.startsWith("Date/Time:")) ?? "",
    ...thread.slice(0, end < 0 ? undefined : end).slice(0, 70),
  ].map((line) => line.slice(0, 210));
}

export function watchFirstStart(
  device: string,
  /** Where it writes what it sees. */
  folder: string,
  /** Where Maestro's helper writes its log. */
  logs: string,
  // The first look comes after most answers do, so a healthy start is hardly touched.
  { run = ask, firstLook = 10_000, nextLook = 15_000, check = 500 } = {},
): FirstStart {
  const file = join(folder, firstStartFile);
  const write = (...lines: string[]) => {
    try {
      appendFileSync(file, `${lines.join("\n")}\n`);
    } catch {
      // What was seen is lost, but the taps go on and the last line is still printed.
      console.error("The recording of the first start can't be saved.");
    }
  };
  const stopping = new AbortController();
  /** Everything Maestro's helper has said so far. */
  const helper = () =>
    globSync("**/xctest_runner*.log", { cwd: logs })
      .map((name) => readFileSync(join(logs, name), "utf8"))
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
    // One second, looking every 100 ms. It took 25 to 37 s on a busy Mac, and it can look at a frozen program.
    // `sample` took more than 90 s there, so it never showed anything.
    const words = [board, "1", "100", "-onlyTarget", "-noBinary", "-stdout"];
    write(...mainThread(await run("sudo", "-n", "spindump", ...words)));
  };

  /** When the lookup began and ended, for the home screen's own log. */
  let began = Date.now();
  let ended: number | undefined;

  const watch = async (): Promise<string> => {
    while (!helper().includes(asking)) {
      if (stopping.signal.aborted) return "Maestro never asked the iPhone which apps are open.";
      await rest();
    }
    const since = Date.now();
    began = since;
    let next = firstLook;
    let looking: Promise<void> | undefined;
    let problem = "";
    for (;;) {
      const now = Date.now();
      const said = helper();
      const isLost = said.includes(gaveUp);
      const isOver = isLost || answered.test(said);
      if (isOver || stopping.signal.aborted) {
        // What the helper writes can reach the file late, so its own times are the ones to trust.
        const asked = timeOf("request: POST /deviceInfo", said);
        const heard = timeOf("Detected running apps", said);
        const isTimed = isOver && asked !== undefined && heard !== undefined;
        if (isTimed) began = asked;
        ended = isTimed ? heard : now;
        const seconds = `${String(Math.round((ended - began) / 1000))} s`;
        // A look that is still going began before the answer, so it is worth having.
        await looking;
        if (isLost)
          return `The iPhone never said which apps are open. Maestro gave up after about ${seconds} (issue 373).${problem}`;
        if (isOver) return `The iPhone said which apps are open after about ${seconds}.${problem}`;
        return `Maestro stopped after about ${seconds}, before the iPhone said which apps are open.${problem}`;
      }
      if (looking === undefined && now - since >= next) {
        // Not waited for: a look can hang on a stuck home screen, and the answer must still be seen on time.
        looking = look(now - since)
          .catch((error: unknown) => {
            problem = ` A look at the phone failed: ${String(error)}`;
          })
          .finally(() => {
            looking = undefined;
            next = Date.now() - since + nextLook;
          });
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
      // Only the time around the lookup. Maestro can take minutes more to end, and those lines say nothing.
      const at = (time: number) => `@${String(Math.round(time / 1000))}`;
      const about =
        'process == "SpringBoard" AND (messageType == error OR messageType == fault OR subsystem CONTAINS[c] "accessibility")';
      const from = at(began - 30_000);
      const until = at((ended ?? Date.now()) + 10_000);
      const words = ["log", "show", "--start", from, "--end", until, "--style", "compact"];
      words.push("--predicate", about);
      const log = await run("xcrun", "simctl", "spawn", device, ...words);
      const lines = log.trimEnd().split("\n").slice(-150);
      write("\nwhat the home screen logged", ...lines.map((line) => line.slice(0, 260)));
    },
  };
}
