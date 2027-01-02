// Runs the real run-phone-journeys.ts in a program of its own, with stand-ins for the phone, Maestro and
// our server. The journeys are made up too, and each test says what goes wrong in them.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  globSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";

import { relayPort } from "./relay.ts";
import { freePort } from "./wait.ts";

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
import { appendFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
export async function startWorld() {
  const textsFile = join(mkdtempSync(join(tmpdir(), "sent-")), "texts");
  writeFileSync(textsFile, JSON.stringify({ phone: "+13075550120", code: "${code}" }) + "\\n");
  const serverLog = () => "The server sent ${code}.";
  const stop = () => { ${stop} };
  return { serverUrl: "http://127.0.0.1:9", databaseUrl: "", textsFile, emailsFile: "", serverLog, serverLater: startWorld, stop };
}`;

const journey = (ending: string) => `
import { appendFileSync } from "node:fs";
export async function journey({ taps }) {
  await taps("smoke/tabs.yaml");
  appendFileSync(process.env.EVENTS, "a journey tapped\\n");
  ${ending}
}`;

interface Broken {
  /** How the first journey ends, after its taps. The second always passes. */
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
  const at = mkdtempSync(join(tmpdir(), "run-"));
  const events = join(at, "events");
  const happened = () =>
    existsSync(events) ? readFileSync(events, "utf8").trim().split("\n") : [];
  try {
    const journeys = join(at, "tests", "journeys");
    const programs = join(at, "programs");
    for (const folder of [join(journeys, "made-up"), programs])
      mkdirSync(folder, { recursive: true });
    for (const file of globSync("*.ts", { cwd: import.meta.dirname, exclude: ["*.test.ts"] }))
      cpSync(join(import.meta.dirname, file), join(journeys, file));
    writeFileSync(join(at, "package.json"), '{"type":"module"}');
    // Each test file runs at the same time as others, so the relay can't use its own port here.
    const relay = readFileSync(join(journeys, "relay.ts"), "utf8");
    const port = String(await freePort());
    writeFileSync(join(journeys, "relay.ts"), relay.replace(String(relayPort), port));
    if (clings) {
      // The run gives Maestro half a minute to close by itself. Here it never does.
      const opener = readFileSync(join(journeys, "maestro.ts"), "utf8");
      assert.match(opener, /close: 30_000/);
      writeFileSync(join(journeys, "maestro.ts"), opener.replace("close: 30_000", "close: 100"));
    }
    writeFileSync(join(journeys, "world.ts"), world(stop));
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
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      [join(journeys, "run-phone-journeys.ts"), "android", "none", "none.apk", proof],
      {
        env: {
          ...process.env,
          PATH: `${programs}${delimiter}${process.env.PATH ?? ""}`,
          TMPDIR: at,
          EVENTS: events,
        },
        encoding: "utf8",
        timeout: 60_000,
      },
    );
    const opened = new Set(happened().flatMap((event) => /\d+$/.exec(event) ?? []));
    // No run may leave a Maestro open on the phone. Checked here, so it holds for every test.
    assert.deepEqual([...opened].filter(wasLeftOpen), [], stdout + stderr);
    return {
      status,
      stdout,
      stderr,
      printed: stdout + stderr,
      events: happened(),
      saved: globSync("**/server.log", { cwd: proof })
        .sort()
        .map((file) => readFileSync(join(proof, file), "utf8")),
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
    stop: 'throw new Error("It won\'t stop.");',
    clings: true,
  });
  assert.equal(status, 1, stderr);
  assert.match(stderr, /It won't stop\./);
  assert.deepEqual(inOrder(events), ["maestro opens 1", "a journey tapped"]);
});
