// Keeps one Maestro open for the whole phone run. Starting it takes half a minute on the iPhone, and a run
// has about 28 files of taps, so starting it for each file was more than half of the run (issue 252).
// `maestro mcp` reads one question per line and answers with one line: https://docs.maestro.dev
import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { once } from "node:events";
import { globSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { createInterface } from "node:readline";

import { hideCodes } from "./hide-codes.ts";

/** How one file of taps ended. */
interface Ending {
  readonly isGood: boolean;
  /** Maestro's own words for what went wrong. */
  readonly reason: string;
  /** Maestro didn't find the phone, so no tap was tried. */
  readonly neverStarted: boolean;
  /** Everything Maestro answered. */
  readonly answer: string;
}

export interface Maestro {
  /** Runs one file of taps, and starts Maestro first if it isn't open. Throws when Maestro stops or takes too long. */
  readonly run: (file: string, values: Readonly<Record<string, string>>) => Promise<Ending>;
  /** Everything on the phone's screen, as JSON. Undefined when Maestro isn't open. */
  readonly look: () => Promise<string | undefined>;
  /** Where Maestro will write its logs, until it has used the phone once. Undefined after that. */
  readonly logsOfFirstStart: () => string | undefined;
  /** Saves what Maestro logged since the last time this was called. */
  readonly saveLogs: (folder: string) => void;
  /** Where the sign-in codes of the journey that starts now are read. */
  readonly hideCodesFrom: (codes: () => readonly string[]) => void;
  /**
   * Every sign-in code of this run so far. Maestro stays open, so it can still say or log a code after its
   * journey. Ask before the world of a journey stops, because that takes its texts away.
   */
  readonly codes: () => readonly string[];
  /** Once a world takes an unknown code away, even later tools can repeat it. */
  readonly withholdOutput: () => void;
  readonly canPublish: boolean;
  /** Closes Maestro and takes its helper off the phone. The next taps start a new one. */
  readonly close: () => Promise<void>;
}

interface Limits {
  /** The longest one file of taps may take, with Maestro's start. */
  readonly run: number;
  readonly look: number;
  /** After this, a Maestro that doesn't close by itself is stopped. */
  readonly close: number;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parse(words: string): unknown {
  try {
    return JSON.parse(words);
  } catch {
    return undefined;
  }
}

/** JSON can leave a part out or call it null. Both say there is none. */
function isThere(part: unknown): boolean {
  return part !== undefined && part !== null;
}

/** The words in Maestro's answer, and whether it calls them an error. */
function wordsIn(result: unknown): { words: string; isError: boolean } {
  const { content, isError } = isObject(result) ? result : {};
  const parts = Array.isArray(content) ? (content as unknown[]) : [];
  const words = parts
    .map((part) => (isObject(part) && typeof part.text === "string" ? part.text : ""))
    .join("\n");
  return { words, isError: isThere(isError) && isError !== false };
}

/** Taps count as good only when Maestro says so everywhere. Any other answer is a failure. */
function endingOf(file: string, result: unknown): Ending {
  const { words, isError } = wordsIn(result);
  const said = parse(words);
  const results = isObject(said) && Array.isArray(said.results) ? (said.results as unknown[]) : [];
  const [only] = results;
  const isGood =
    !isError &&
    isObject(said) &&
    said.success === true &&
    !isThere(said.error) &&
    results.length === 1 &&
    isObject(only) &&
    only.success === true &&
    !isThere(only.error) &&
    // Maestro gives back the whole path it was given.
    only.file === file;
  const error = isObject(only) && typeof only.error === "string" ? only.error : undefined;
  return {
    isGood,
    reason: error ?? (isObject(said) || words === "" ? "Maestro gave no reason." : words),
    // Maestro looks for the phone before it reads the taps. Once a tap was tried, its answer is JSON.
    neverStarted: isError && /^[^{\n]*Device with id \S+ is not connected\.?$/.test(words),
    answer: words,
  };
}

export function createMaestro(
  device: string,
  limits: Limits = { run: 600_000, look: 60_000, close: 30_000 },
): Maestro {
  interface Open {
    readonly ask: (method: string, params: unknown) => Promise<unknown>;
    readonly program: ChildProcessWithoutNullStreams;
  }
  let open: Open | undefined;
  /** Outside the proof, because Maestro writes down what it types while it is open. */
  let logs: string | undefined;
  let hasUsedPhone = false;
  const saved = new Map<string, number>();
  const known = new Set<string>();
  let newCodes: () => readonly string[] = () => [];
  const codes = () => {
    for (const code of newCodes()) known.add(code);
    return [...known];
  };
  let canPublish = true;
  const print = (to: NodeJS.WriteStream, line: string) => {
    if (!canPublish) return;
    // Asked for each line, because a code can be texted while the taps run.
    try {
      to.write(`${hideCodes(line, codes())}\n`);
    } catch {
      // This callback runs outside the journey's try/catch. A parse error can quote a code too.
      process.exitCode = 1;
      console.error("Sign-in codes couldn't be read. Maestro output withheld.");
    }
  };

  const logFolder = () => (logs ??= mkdtempSync(join(tmpdir(), "maestro-")));

  /** Makes the next taps start a new Maestro, unless that happened already. */
  const forget = (program: Open["program"]) => {
    if (open?.program === program) open = undefined;
  };

  function start(): Open {
    // Kept open like this, Maestro always gives its helper on Android port 7001 (read in 2.14.0's code), and
    // Android gives its own connections ports from 32768 up. `maestro test` takes any port that is free on
    // this machine, and something on the phone can already hold that one.
    // The relay is in this program, so nothing here may stop it from answering the app.
    const program = spawn("maestro", ["mcp", "--no-viewer"], {
      env: { ...process.env, XDG_STATE_HOME: logFolder() },
    });
    const waiting = new Map<
      number,
      { resolve: (result: unknown) => void; reject: (error: Error) => void }
    >();
    let asked = 0;
    let ended: Error | undefined;
    const end = (error: Error) => {
      ended ??= error;
      forget(program);
      for (const { reject } of waiting.values()) reject(ended);
      waiting.clear();
    };
    program.once("error", end);
    // "close" comes after the last of what it printed.
    program.once("close", (status) => {
      end(new Error(`Maestro stopped by itself (${String(status)}).`));
    });
    // Writing to a Maestro that just stopped is an error here. "close" says so already.
    program.stdin.on("error", () => undefined);
    // Whole lines, because a code could arrive in two pieces.
    createInterface(program.stderr).on("line", (line) => {
      print(process.stderr, line);
    });
    createInterface(program.stdout).on("line", (line) => {
      const answer = parse(line);
      const question = isObject(answer) && !("method" in answer) ? Number(answer.id) : undefined;
      const asker = question === undefined ? undefined : waiting.get(question);
      if (!isObject(answer) || question === undefined || !asker) {
        print(process.stdout, line);
        return;
      }
      waiting.delete(question);
      // An answer that holds both isn't a good one.
      if ("result" in answer && !isThere(answer.error)) asker.resolve(answer.result);
      else {
        // Its words can hold a code, so they are printed and never put in the error.
        print(process.stderr, line);
        asker.reject(new Error("Maestro refused what it was asked. Its words are in the log."));
      }
    });
    const tell = (message: object) => {
      program.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
    };
    const ask: Open["ask"] = (method, params) =>
      new Promise((resolve, reject) => {
        if (ended) {
          reject(ended);
          return;
        }
        asked += 1;
        waiting.set(asked, { resolve, reject });
        tell({ id: asked, method, params });
      });
    const clientInfo = { name: "phone-journeys", version: "1" };
    const ready = ask("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo,
    }).then(() => {
      tell({ method: "notifications/initialized" });
    });
    return {
      program,
      ask: async (method, params) => {
        await ready;
        return ask(method, params);
      },
    };
  }

  async function close(): Promise<void> {
    const closing = open;
    open = undefined;
    if (closing) await stop(closing.program);
    const previousLogs = logs;
    logs = undefined;
    saved.clear();
    if (previousLogs !== undefined) rmSync(previousLogs, { recursive: true, force: true });
  }

  async function stop(program: ChildProcessWithoutNullStreams): Promise<void> {
    // One that never started has no process to wait for.
    if (program.pid === undefined || program.exitCode !== null || program.signalCode !== null)
      return;
    const exit = once(program, "exit");
    // The end of its questions is how Maestro is told to close.
    program.stdin.end();
    const timer = setTimeout(() => program.kill("SIGKILL"), limits.close);
    await exit;
    clearTimeout(timer);
    // What it started can outlive it and hold these open, and then this run would never end.
    program.stdout.destroy();
    program.stderr.destroy();
  }

  /** Asks Maestro to use one of its tools, but never waits longer than `limit`. */
  async function callTool(tool: string, limit: number, details: object): Promise<unknown> {
    open ??= start();
    const { ask, program } = open;
    let timer: NodeJS.Timeout | undefined;
    const tooLong = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error(`Maestro took longer than ${String(limit / 1000)} seconds.`));
      }, limit);
    });
    const answer = ask("tools/call", { name: tool, arguments: { device_id: device, ...details } });
    try {
      return await Promise.race([answer, tooLong]);
    } catch (error) {
      // It may still be tapping, so it can't be used for anything else.
      forget(program);
      answer.catch(() => undefined);
      await stop(program);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    run: async (file, values) => {
      const result = await callTool("run", limits.run, { files: [file], env: values });
      const ending = endingOf(file, result);
      hasUsedPhone ||= !ending.neverStarted;
      return ending;
    },
    look: async () => {
      if (!open) return undefined;
      const { words, isError } = wordsIn(await callTool("inspect_screen", limits.look, {}));
      return isError ? undefined : words;
    },
    logsOfFirstStart: () => (hasUsedPhone ? undefined : logFolder()),
    saveLogs: (folder) => {
      if (logs === undefined) return;
      mkdirSync(folder, { recursive: true });
      for (const file of globSync("**/*.log", { cwd: logs })) {
        const all = readFileSync(join(logs, file));
        const from = saved.get(file) ?? 0;
        // Whole lines only, or half a code could be saved now and the other half with the next taps.
        const to = all.lastIndexOf("\n") + 1;
        saved.set(file, to);
        if (to > from) writeFileSync(join(folder, basename(file)), all.subarray(from, to));
      }
    },
    hideCodesFrom: (source) => {
      // The last ones of the journey before, if its texts are still there.
      codes();
      newCodes = source;
    },
    codes,
    withholdOutput: () => {
      canPublish = false;
    },
    get canPublish() {
      return canPublish;
    },
    close,
  };
}
