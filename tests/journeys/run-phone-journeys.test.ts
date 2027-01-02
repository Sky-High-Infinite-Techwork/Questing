// Runs the real run-phone-journeys.ts in a program of its own, with stand-ins for the phone, Maestro and
// our server. The journeys are made up too, and each test says what goes wrong in them.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  readdirSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";

import { relayPort } from "./relay.ts";

const code = "482913";
const first = "made-up/1-first.phone.ts";
const second = "made-up/2-second.phone.ts";

/**
 * It writes down when it opens and closes, and says every tap went well. One that `clings` stays open when its
 * questions end. They also end when the run breaks, so any other closes by itself then, whatever the run did.
 */
const maestro = (clings: boolean) => `
const { appendFileSync } = require("node:fs");
const says = (word) => appendFileSync(process.env.EVENTS, "maestro " + word + " " + process.pid + "\\n");
says("opens");
const lines = require("node:readline").createInterface(process.stdin);
lines.on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  const taps = () => {
    const results = [{ file: params.arguments.files[0], success: true }];
    return { content: [{ type: "text", text: JSON.stringify({ success: true, results }) }] };
  };
  console.log(JSON.stringify({ jsonrpc: "2.0", id, result: method === "initialize" ? {} : taps() }));
});
${clings ? "setInterval(() => {}, 1000);" : 'lines.on("close", () => says("closes"));'}`;

/** Each world has a text with a code in it, like after a log in. */
const world = (stop: string) => `
import { appendFileSync, mkdtempSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
export async function startWorld() {
  const textsFile = join(mkdtempSync(join(tmpdir(), "sent-")), "texts");
  writeFileSync(textsFile, JSON.stringify({ phone: "+13075550120", code: "${code}" }) + "\\n");
  const serverLog = () => "The server sent ${code}.";
  const stop = () => { unlinkSync(textsFile); ${stop} };
  return { serverUrl: "http://127.0.0.1:9", databaseUrl: "", textsFile, emailsFile: "", serverLog, stop };
}`;

const journey = (ending: string) => `
import { appendFileSync } from "node:fs";
export async function journey({ taps, world }) {
  await taps("smoke/tabs.yaml");
  appendFileSync(process.env.EVENTS, "a journey tapped\\n");
  ${ending}
}`;

// Run a fresh copy of the CLI per fault in one isolated process. The fake children keep
// the sweep fast, but hold the event loop open like real processes until explicitly stopped.
const sweepRunner = String.raw`
import assert from "node:assert/strict";
import child from "node:child_process";
import fs from "node:fs";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { syncBuiltinESMExports } from "node:module";
import { basename } from "node:path";
import os from "node:os";

let calls, fault, partial, active = 0, descriptor;
let laterFailure;
const write = fs.writeFileSync;
function breaks(name) {
  calls.push(name);
  return calls.length === fault;
}
function fail() { throw new Error("Synthetic fault ${code}"); }
// Ignore module loading, fixture seed/records and discovery before there is a journey.
// The outer proof directory is a startup prerequisite. A world that cannot start ends the run.
// First-start sampling commands need a stalled helper and are covered in first-start.test.ts.
for (const name of ["readFileSync", "writeFileSync", "appendFileSync", "openSync", "truncateSync", "cpSync", "rmSync", "mkdirSync", "mkdtempSync", "renameSync", "globSync", "readdirSync"]) {
  const real = fs[name];
  fs[name] = (file, ...args) => {
    // Glob also calls readdirSync internally, including during discovery before the first journey.
    if (name === "readdirSync" && !String(file).startsWith(os.tmpdir() + "/proof-")) return real(file, ...args);
    if (laterFailure === "later-start-logs" && name === "globSync" && file === "**/*.log") fail();
    if (name === "globSync" && file === "*/*.phone.ts") return real(file, ...args);
    if (name === "mkdtempSync" && !file.endsWith("maestro-") && !file.endsWith("proof-clean-")) return real(file, ...args);
    if (typeof file !== "string" || file.endsWith(".ts") || file === process.env.EVENTS ||
        (file.endsWith("/texts") && name === "writeFileSync") ||
        (name === "openSync" && !(file.endsWith("device-simulator.log") && args[0] === "w"))) return real(file, ...args);
    if (!breaks(name + " " + basename(file).replace(/^(proof|maestro)-.+$/, "$1"))) {
      const answer = real(file, ...args);
      if (name === "openSync") descriptor = answer;
      return answer;
    }
    if (partial) {
      if (name === "readFileSync") real(file, ...args).slice(0, 2);
      if (name === "writeFileSync" || name === "appendFileSync") real(file, args[0].slice(0, 3));
      if (name === "cpSync") fs.mkdirSync(args[0], { recursive: true });
      if (name === "openSync" || name === "truncateSync") fs.writeFileSync(file, "");
      if (["rmSync", "renameSync", "mkdirSync", "mkdtempSync", "readdirSync", "globSync"].includes(name)) real(file, ...args);
    }
    fail();
  };
}
const close = fs.closeSync;
fs.closeSync = fd => {
  if (fd !== descriptor) return close(fd);
  descriptor = undefined;
  close(fd);
  if (breaks("closeSync")) fail();
};
child.execFileSync = (name, args, options) => {
  if (!options.timeout || options.killSignal !== "SIGKILL" || options.stdio !== "pipe") console.error("Unbounded or unhidden " + name);
  if (breaks(name + " " + args.join(" "))) {
    if (partial) throw Object.assign(Error("Command failed: " + name + "\npartial ${code}"), { stderr: Buffer.from("${code}") });
    fail();
  }
  if (name === "ps") return "8 /busy-${code}" + process.env.HISTORY;
  if (name === "unzip" || args.includes("screencap")) return Buffer.from("{}");
  return Buffer.from("none\tdevice\nPhone said ${code}" + (process.env.HISTORY || ""));
};
child.execFile = (name, args, options, callback) => {
  if (!options.timeout || options.killSignal !== "SIGKILL") console.error("Unbounded or unhidden " + name);
  const error = breaks("async " + name) ? Error("Log failed ${code}") : null;
  callback(error, { stdout: "test ${code}" });
};
child.spawn = (name, args, options) => {
  const broken = breaks(name);
  const later = process.env.HISTORY && process.env.MODE.startsWith("later-");
  if (later && name === "maestro" && process.env.MODE.startsWith("later-start")) {
    laterFailure = process.env.MODE;
    write(options.env.XDG_STATE_HOME + "/startup.log", "Starting " + process.env.HISTORY + "\n");
    fail();
  }
  if (broken && !partial) fail();
  const program = new EventEmitter();
  const timer = setInterval(() => {}, 1000);
  active++;
  program.kill = () => {
    if (program.exitCode === 0) return;
    program.exitCode = 0;
    clearInterval(timer);
    active--;
    program.emit("exit", 0);
    program.emit("close", 0);
  };
  if (name === "xcrun") {
    fs.writeSync(options.stdio[2], "Typed ${code}" + process.env.HISTORY + "\n");
  } else {
    write(options.env.XDG_STATE_HOME + "/typed-${code}.log", "Typed ${code}" + process.env.HISTORY + "\n");
    program.pid = 1;
    program.exitCode = program.signalCode = null;
    program.stdout = new PassThrough();
    program.stderr = new PassThrough();
    program.stdin = new PassThrough();
    program.stdin.on("end", program.kill);
    program.stdin.on("data", line => {
      const { id, params, method } = JSON.parse(line);
      if (id === undefined) return;
      const result = {};
      if (method !== "initialize") {
        const missed = later && process.env.MODE === "later-taps";
        if (missed && params.name === "run") laterFailure = "later-taps";
        const error = missed ? "Missed " + process.env.HISTORY
          : process.env.MODE === "taps" ? "Missed ${code}" : undefined;
        const results = [{ file: params.arguments.files?.[0], success: true, error }];
        const answer = params.name === "inspect_screen" && missed
          ? { elements: [{ txt: "Still showing " + process.env.HISTORY }] }
          : { success: true, results };
        result.content = [{ text: JSON.stringify(answer) }];
        program.stderr.write("Typed ${code}" + process.env.HISTORY + "\n");
      }
      if (!broken) program.stdout.write(JSON.stringify({ id, result }) + "\n");
    });
  }
  if (broken) queueMicrotask(() => {
    program.emit("error", Error("start failed ${code}"));
    program.kill();
  });
  return program;
};
os.loadavg = () => [0,0,0];
syncBuiltinESMExports();
const proof = process.argv[5];
const run = async (index, halfway, mode = "fail", torn = false) => {
  process.env.MODE = mode;
  process.env.TORN = String(torn);
  laterFailure = undefined;
  process.env.HISTORY = "";
  fault = index;
  partial = halfway;
  calls = [];
  process.exitCode = 0;
  const id = mode + "-" + index + "-" + halfway + "-" + torn;
  process.argv[5] = proof + "/" + id;
  const output = [];
  const collect = line => { output.push(String(line)); return true; };
  const { write } = process.stdout;
  const stderr = process.stderr.write;
  process.stdout.write = process.stderr.write = collect;
  try {
    await import("./run-phone-journeys.ts?" + id);
  } finally {
    process.stdout.write = write;
    process.stderr.write = stderr;
  }
  const printed = output.join("");
  const why = JSON.stringify({ index, halfway, call: calls[index-1], printed });
  assert.equal(active, 0, why);
  assert.equal(descriptor, undefined, why);
  assert.ok(calls.length >= index, why);
  assert.doesNotMatch(printed, /Unbounded or unhidden|${code}|34 38 32 39 31 33|771204/, why);
  assert.ok(printed.includes("=== ${second}"), why);
  if (mode === "pass") {
    assert.ok(printed.includes("passed: ${second}"), why);
    assert.equal(process.exitCode, index ? 1 : 0, why);
    if (!index) {
      assert.ok(printed.includes("passed: ${first}"), why);
      for (const name of ["phone.log", "server.log", "relay.json"]) {
        assert.ok(fs.existsSync(process.argv[5] + "/made-up-2-second.phone.ts/" + name), why);
      }
    } else if (calls[index - 1].startsWith("readdirSync ") && index > calls.indexOf("writeFileSync server.log")) {
      assert.ok(printed.includes("Couldn't save the proof for ${first}."), why);
      assert.ok(!fs.existsSync(process.argv[5] + "/made-up-1-first.phone.ts"), why);
      assert.ok(fs.existsSync(process.argv[5] + "/made-up-2-second.phone.ts/server.log"), why);
      assert.equal(calls.filter(name => name === "cpSync proof").length, 1, why);
    } else assert.match(printed, /Maestro couldn't close cleanly|Couldn't save the proof|Proof withheld|Maestro output withheld/, why);
    return calls;
  }
  assert.equal(process.exitCode, 1, why);
  if (mode.startsWith("later-")) {
    const later = printed.slice(printed.indexOf("=== ${second}"));
    assert.ok(printed.includes("${first} failed on"), why);
    assert.ok(!later.includes("throwing journey error"), why);
    assert.equal(calls.filter(name => name === "maestro").length, 2, why);
    assert.equal(fs.existsSync(process.argv[5]), !torn, why);
    if (mode !== "later-stop") assert.equal(laterFailure, mode, why);
    if (mode === "later-stop") {
      assert.ok(later.includes("passed: ${second}"), why);
      assert.ok(later.includes(torn ? "The run stopped. Sign-in codes unreadable" : "Shutdown [code]"), why);
    } else if (torn) {
      assert.ok(printed.includes("Proof withheld"), why);
      assert.ok(later.includes("${second} failed on " + process.argv[2] + ". Error: codes unreadable"), why);
      assert.doesNotMatch(later, /--- the end of|--- on the screen|Still showing|Starting /, why);
    } else if (mode === "later-start-logs") {
      assert.match(later, /Maestro couldn't start or finish/, why);
      assert.match(later, /Maestro's logs couldn't be saved or read\./, why);
    } else if (mode === "later-start") {
      assert.match(later, /Maestro couldn't start or finish/, why);
      assert.ok(later.includes("Starting [code]"), why);
    } else {
      assert.match(later, /--- the end of answer\.json\n[^\n]*Missed \[code\]/, why);
      assert.ok(later.includes("--- on the screen\nStill showing [code]"), why);
    }
    return calls;
  }
  if (mode === "taps") {
    assert.match(printed.slice(0, printed.indexOf("=== ${second}")), /::error::.*failed on .*The taps in .* failed. Missed \[code\]/, why);
    return calls;
  }
  if (mode !== "fail") {
    assert.ok(printed.includes(mode + ": codes unreadable"), why);
    assert.ok(printed.includes("Proof withheld"), why);
    assert.ok(printed.includes(mode === "TypeError" ? "passed: ${second}" : "${second} failed on"), why);
    return calls;
  }
  for (const file of ["${first}", "${second}"]) {
    const start = printed.indexOf("=== " + file);
    const report = printed.indexOf("::error::" + file);
    assert.ok(start >= 0 && report > start, why);
    const next = printed.indexOf("=== ", start + 4);
    const after = printed.slice(start, next < 0 ? undefined : next);
    if (after.includes("throwing journey error")) assert.match(after, /Code \[code\] didn't work|codes unreadable/, why);
    assert.doesNotMatch(after.split("::error::")[0], /couldn't close cleanly|Couldn't save the proof/, why);
  }
  if (calls[index-1] === "writeFileSync answer.json") assert.doesNotMatch(printed, /The taps in .* failed/, why);
  assert.ok(printed.includes("Code [code] didn't work."), why);
  return calls;
};
await run(0, false, "TypeError");
await run(0, false, "SyntaxError");
// The same second failure must show redacted diagnostics with readable history
// and publish nothing from the phone when the earlier code was never known.
for (const mode of ["later-taps", "later-start", "later-stop"]) {
  for (const torn of [false, true]) await run(0, false, mode, torn);
}
await run(0, false, "later-start-logs");
// When reporting failed taps also breaks, the taps are still the first error.
const taps = await run(0, false, "taps");
const reports = ["writeFileSync answer.json", "writeFileSync screen.json", "readFileSync answer.json"];
if (process.argv[2] === "iphone") reports.push("async xcrun", "readFileSync first-start.txt");
for (const name of reports) {
  assert.ok(taps.includes(name), name);
  // A report is read when hiding codes, again when printing and again when saving proof.
  for (const [i, call] of taps.entries()) if (call === name) await run(i + 1, true, "taps");
}
const passing = await run(0, false, "pass");
for (const name of ["writeFileSync server.log", "writeFileSync relay.json", "writeFileSync phone.log", "cpSync proof", "rmSync maestro"]) {
  assert.ok(passing.includes(name), name);
  await run(passing.indexOf(name) + 1, false, "pass");
}
// The last read precedes stopping the world. The read after spawning Maestro guards its stderr.
const firstSave = passing.indexOf("writeFileSync server.log");
// A passing journey must turn red on an incomplete proof scan, including inside the taps folder.
const beforeCopy = passing.slice(firstSave, passing.indexOf("cpSync proof"));
assert.ok(beforeCopy.includes("readdirSync proof"), beforeCopy);
assert.ok(beforeCopy.some(name => name.startsWith("readdirSync 1-")), beforeCopy);
for (const [i, call] of beforeCopy.entries()) {
  if (call.startsWith("readdirSync ")) {
    for (const halfway of [false, true]) await run(firstSave + i + 1, halfway, "pass");
  }
}
const lost = await run(passing.lastIndexOf("readFileSync texts", firstSave) + 1, false, "pass");
assert.equal(lost.filter(name => name === "maestro").length, 2, "restart after losing codes");
await run(passing.lastIndexOf("readFileSync texts") + 1, false, "pass");
await run(passing.indexOf("readFileSync texts", passing.indexOf("maestro")) + 1, false, "pass");
const baseline = await run(0, false);
assert.ok(baseline.includes("writeFileSync answer.json"));
assert.ok(baseline.includes("readFileSync texts"));
assert.ok(baseline.includes("maestro"));
assert.ok(baseline.some(name => name.startsWith("renameSync ")));
assert.ok(baseline.includes("readdirSync proof"));
if (process.argv[2] === "iphone") assert.ok(baseline.includes("closeSync"));
assert.ok(baseline.some(line => line.startsWith(process.argv[2] === "iphone" ? "xcrun" : "unzip")));
for (let i = 1; i <= baseline.length; i++) {
  for (const halfway of [false, true]) {
    const replay = await run(i, halfway);
    assert.equal(replay[i-1], baseline[i-1]);
  }
}
process.exitCode = 0;
console.log(process.argv[2], baseline.length, "calls, two failures each");
`;

interface Broken {
  readonly sweep?: "iphone" | "android";
  /** How the first journey ends, after its taps. The second passes outside the sweep. */
  readonly ending?: string;
  /** What `adb devices` does. Everything else that is asked of the phone works. */
  readonly list?: string;
  /** What reading the phone's log does. */
  readonly log?: string;
  /** Maestro stays open until the run stops it. */
  readonly clings?: boolean;
  /** What `ps` does. */
  readonly ps?: string;
  /** What stopping a world does. */
  readonly stop?: string;
}

/** True when this program was still running. It isn't any more. */
function wasLeftOpen(id: string): boolean {
  try {
    return process.kill(Number(id), "SIGKILL");
  } catch {
    return false;
  }
}

async function runWith(broken: Broken) {
  const { ending = "", list = "", log = "", clings = false, ps = "", stop = "" } = broken;
  const at = await mkdtemp(join(tmpdir(), "run-"));
  const events = join(at, "events");
  const happened = () =>
    existsSync(events) ? readFileSync(events, "utf8").trim().split("\n") : [];
  try {
    const journeys = join(at, "tests", "journeys");
    const programs = join(at, "programs");
    for (const folder of [join(journeys, "made-up"), programs])
      mkdirSync(folder, { recursive: true });
    for (const file of readdirSync(import.meta.dirname).filter(
      (name) => name.endsWith(".ts") && !name.endsWith(".test.ts"),
    ))
      cpSync(join(import.meta.dirname, file), join(journeys, file));
    writeFileSync(join(at, "package.json"), '{"type":"module"}');
    const relay = readFileSync(join(journeys, "relay.ts"), "utf8");
    // No phone connects to this fixture. Let each listen bind its own port without a reservation gap.
    const isolated = relay.replace(
      `export const relayPort = ${String(relayPort)};`,
      "export const relayPort = 0;",
    );
    assert.notEqual(isolated, relay);
    writeFileSync(join(journeys, "relay.ts"), isolated);
    if (clings) {
      // The run gives Maestro half a minute to close by itself. Here it never does.
      const opener = readFileSync(join(journeys, "maestro.ts"), "utf8");
      assert.match(opener, /close: 30_000/);
      writeFileSync(join(journeys, "maestro.ts"), opener.replace("close: 30_000", "close: 100"));
    }
    const shutdown = `if (process.env.MODE === "shutdown") throw new Error("Shutdown " + process.env.HISTORY);`;
    writeFileSync(join(journeys, "world.ts"), world(broken.sweep ? shutdown : stop));
    writeFileSync(
      join(journeys, "built-server.ts"),
      "export const doFirstWork = () => Promise.resolve(1);",
    );
    writeFileSync(join(journeys, first), journey(ending));
    writeFileSync(join(journeys, second), journey(""));
    const adb = `
      const asked = process.argv.slice(2).join(" ");
      if (asked === "devices") { ${list || 'console.log("none\\tdevice");'} }
      if (asked.endsWith("logcat -d")) { ${log} }
      if (asked.endsWith("exit-info com.skyhighinfinitetechwork.questing.test")) console.log("It typed ${code}.");`;
    const unzip = `console.log("{}");`;
    for (const [name, words] of Object.entries({ maestro: maestro(clings), adb, unzip, ps }))
      writeFileSync(join(programs, name), `#!${process.execPath}\n${words}`, { mode: 0o755 });
    // Without its package.json, a folder's programs would be read as modules.
    writeFileSync(join(programs, "package.json"), '{"type":"commonjs"}');

    const proof = join(at, "proof");
    const { sweep } = broken;
    if (sweep) {
      writeFileSync(join(journeys, "sweep.mjs"), sweepRunner);
      mkdirSync(join(at, "EXConstants.bundle"));
      writeFileSync(join(at, "EXConstants.bundle/app.config"), "{}");
      const failUnlessPassing = `if (process.env.MODE !== "pass") { console.info("throwing journey error"); ${failing} }`;
      writeFileSync(
        join(journeys, first),
        journey(`
        const mode = process.env.MODE;
        if (mode.startsWith("later-")) {
          process.env.HISTORY = "771204";
          appendFileSync(world.textsFile, process.env.TORN === "true" ? "{torn" : '{"code":"771204"}');
        }
        if (mode === "SyntaxError" || mode === "TypeError") {
          process.env.HISTORY = "771204";
          appendFileSync(world.textsFile, mode === "SyntaxError" ? "{torn" : '{"code":771204}');
          throw new globalThis[mode]("Private 771204");
        }
        ${failUnlessPassing}`),
      );
      writeFileSync(
        join(journeys, second),
        journey(`if (process.env.MODE === "later-stop") process.env.MODE = "shutdown";
          else if (!process.env.MODE.startsWith("later-") && process.env.MODE !== "TypeError") { ${failUnlessPassing} }`),
      );
    }
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      [
        join(journeys, sweep ? "sweep.mjs" : "run-phone-journeys.ts"),
        sweep ?? "android",
        "none",
        at,
        proof,
      ],
      {
        env: {
          ...process.env,
          PATH: `${programs}${delimiter}${process.env.PATH ?? ""}`,
          TMPDIR: at,
          EVENTS: events,
          HOME: at,
        },
        encoding: "utf8",
        timeout: 60_000,
      },
    );
    const opened = new Set(happened().flatMap((event) => /\d+$/.exec(event) ?? []));
    // No run may leave a Maestro open on the phone. Checked here, so it holds for every test.
    assert.deepEqual([...opened].filter(wasLeftOpen), [], stdout + stderr);
    const saved: string[] = [];
    const files = existsSync(proof)
      ? readdirSync(proof, { recursive: true, encoding: "utf8" }).sort()
      : [];
    for (const file of files) {
      assert.ok(!file.includes(code) && !file.includes("771204"));
      const path = join(proof, file);
      if (statSync(path).isFile()) {
        const data = readFileSync(path);
        assert.ok(!data.includes(code) && !data.includes("771204"), file);
        if (file.endsWith("/server.log")) saved.push(data.toString("utf8"));
      }
    }
    return {
      status,
      stdout,
      stderr,
      printed: stdout + stderr,
      events: happened(),
      saved,
    };
  } finally {
    rmSync(at, { recursive: true });
  }
}

/** What happened, with each Maestro called by the order it opened in. */
function inOrder(events: string[]): string[] {
  const opened = [...new Set(events.flatMap((event) => /\d+$/.exec(event) ?? []))];
  return events.map((event) => event.replace(/\d+$/, (id) => String(opened.indexOf(id) + 1)));
}

/** The first journey fails, and the second gets a Maestro that saw none of it. */
const freshMaestro = [
  ...["maestro opens 1", "a journey tapped", "maestro closes 1"],
  ...["maestro opens 2", "a journey tapped", "maestro closes 2"],
];

const failing = `throw new Error("Code ${code} didn't work.");`;
const failed = `::error::${first} failed on android. Code [code] didn't work.\n`;

await test("journeys that pass share one Maestro, and the run is green", async () => {
  const { status, printed, events, saved } = await runWith({});
  assert.equal(status, 0, printed);
  assert.deepEqual(inOrder(events), [
    "maestro opens 1",
    "a journey tapped",
    "a journey tapped",
    "maestro closes 1",
  ]);
  assert.deepEqual(saved, ["The server sent [code].", "The server sent [code]."]);
});

for (const [what, broken, says] of [
  ["", {}, failed],
  [
    ", also when the list of phones can't be read",
    { list: "process.exit(1);" },
    `${failed}The list of simulated phones couldn't be read either, so this can't say if the android was ready.\n`,
  ],
  [
    ", also when what this machine is busy with can't be read",
    { ps: "process.exit(1);" },
    `What this machine is busy with couldn't be read.\n${failed}`,
  ],
  [
    ", also when the phone isn't listed",
    { list: 'console.log("none\\toffline");' },
    `::error::The simulated android wasn't listed as ready when ${first} failed. That doesn't say why.`,
  ],
] as const satisfies [string, Broken, string][]) {
  await test(`a journey that fails says so without its code, and the next one starts clean${what}`, async () => {
    const { status, stdout, stderr, printed, events, saved } = await runWith({
      ending: failing,
      ...broken,
    });
    assert.equal(status, 1, printed);
    assert.ok(stderr.includes(says), stderr);
    // The journey's own error, in full.
    assert.match(stderr, /^Error: Code \[code\] didn't work\.\n {4}at journey /m);
    assert.match(stderr, /^It typed \[code\]\.$/m);
    assert.match(stderr, /^What the server printed:\nThe server sent \[code\]\.$/m);
    assert.ok(!printed.includes(code), printed);
    assert.match(stdout, new RegExp(`^passed: ${second}$`, "m"));
    assert.ok(!stdout.includes(`passed: ${first}`));
    assert.deepEqual(inOrder(events), freshMaestro);
    assert.deepEqual(saved, ["The server sent [code].", "The server sent [code]."]);
  });
}

await test("a phone that gives no log and no report hides nothing else, and the next journey runs", async () => {
  const { status, stdout, stderr, events, saved } = await runWith({
    ending: failing,
    log: "process.exit(1);",
  });
  assert.equal(status, 1, stderr);
  assert.ok(stderr.includes(failed), stderr);
  assert.match(
    stderr,
    /^The phone gave no report about the app\.\nWhat the server printed:\nThe server sent \[code\]\.$/m,
  );
  // Once for each journey.
  assert.equal(stderr.match(/^The phone gave no log\.$/gm)?.length, 2);
  assert.match(stdout, new RegExp(`^passed: ${second}$`, "m"));
  assert.deepEqual(inOrder(events), freshMaestro);
  assert.deepEqual(saved, ["The server sent [code].", "The server sent [code]."]);
});

await test("a run that breaks between two journeys is red, and still stops Maestro", async () => {
  // It clings, so only the run can have stopped it. `runWith` checks that it is gone.
  const { status, stderr, events } = await runWith({
    stop: `throw new Error("It won't stop. ${code}");`,
    clings: true,
  });
  assert.equal(status, 1, stderr);
  assert.match(stderr, /It won't stop\. \[code\]/);
  assert.ok(!stderr.includes(code));
  assert.deepEqual(inOrder(events), ["maestro opens 1", "a journey tapped"]);
});

await test("when reporting a shutdown failure also throws, neither error reaches the log", async () => {
  const { status, printed } = await runWith({
    stop: `writeFileSync(textsFile, "bad ${code}");
      throw Error("Shutdown ${code}");`,
  });
  assert.equal(status, 1, printed);
  assert.match(printed, /The run stopped\. Sign-in codes unreadable, details withheld\./);
  assert.ok(!printed.includes(code));
});

await test("every read, save and command can break without hiding the journey failure or leaking a code", async (t) => {
  for (const kind of ["android", "iphone"] as const) {
    const { status, printed } = await runWith({ ending: failing, sweep: kind });
    assert.equal(status, 0, printed);
    assert.match(printed, /calls, two failures each/);
    t.diagnostic(printed.trim());
  }
});

await test("a bad codes file leaves the journey failure visible but withholds its words and proof", async () => {
  const result = await runWith({
    ending: `(await import("node:fs")).writeFileSync(world.textsFile, "bad ${code}");
      throw new Error("Private detail ${code}");`,
  });
  assert.equal(result.status, 1);
  assert.ok(result.stderr.includes(`${first} failed on android`), result.stderr);
  assert.match(result.stderr, /codes.*withheld/i);
  assert.doesNotMatch(result.printed, /Private detail|482913/);
  assert.ok(result.stdout.includes(`passed: ${second}`));
  assert.equal(result.saved.length, 0);
});
