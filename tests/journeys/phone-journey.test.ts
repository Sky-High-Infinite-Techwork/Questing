import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  globSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { mock, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { inspect } from "node:util";
import { crc32, deflateSync } from "node:zlib";

import { createMaestro, type Maestro } from "./maestro.ts";
import { phoneTools, type PhoneTools } from "./phone-journey.ts";
import { type Phone, phones } from "./phones.ts";
import { readPng } from "./pixels.ts";
import { createRelay } from "./relay.ts";
import { freePort } from "./wait.ts";

/**
 * A stand-in for `maestro mcp`. `taps` is the inside of its "run" tool, and gives what went wrong, if anything.
 * It asks the relay like the app would.
 */
const standIn = (runner: string, relayUrl: string, taps: string) => `#!${runner}
const fs = require("node:fs");
const { join } = require("node:path");
const relay = "${relayUrl}/posted";
const phoneSays = join(__dirname, "phone-says");
const logs = join(process.env.XDG_STATE_HOME, "maestro", "tests", "2026-12-27");
fs.mkdirSync(logs, { recursive: true });
fs.appendFileSync(__filename + ".starts", "x");
const starts = fs.readFileSync(__filename + ".starts", "utf8").length;
const text = (words, isError) => ({ content: [{ type: "text", text: words }], isError });
const ended = (file, env, error) =>
  text(JSON.stringify({ success: !error, results: [{ file, success: !error, error }], env_vars: env }), !!error || undefined);
let screen = { ui_schema: { abbreviations: { txt: "text" } }, elements: [] };
const run = async ({ files: [file], env }) => {
  const ending = await (async () => { ${taps} })();
  return typeof ending === "object" ? ending : ended(file, env, ending);
};
const tools = { run, inspect_screen: () => text(JSON.stringify(screen)) };
require("node:readline").createInterface(process.stdin).on("line", async (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  const answer = method === "initialize" ? {} : await tools[params.name](params.arguments);
  const { refused, ...result } = answer;
  const part = { ...(refused && { error: { message: refused } }), ...((!refused || result.content) && { result }) };
  console.log(JSON.stringify({ jsonrpc: "2.0", id, ...part }));
});`;

/** A stand-in for the iPhone's log. It says what the taps put in "phone-says", until it is stopped. */
const phoneLogStandIn = `#!${process.execPath}
const fs = require("node:fs");
const { join } = require("node:path");
if (process.argv.slice(2).join(" ") !== "simctl spawn none log stream --style syslog") process.exit(1);
fs.appendFileSync(join(__dirname, "phone-logs"), process.pid + "\\n");
const says = join(__dirname, "phone-says");
setInterval(() => {
  if (!fs.existsSync(says)) return;
  fs.writeSync(1, fs.readFileSync(says));
  fs.rmSync(says);
}, 5);`;

const notFound = `text("Failed to run flow: Device with id none is not connected", true)`;

/** For taps: lets the phone log these words, and waits until it did. */
const phoneLogs = (words: string) => `
  fs.writeFileSync(phoneSays + "-soon", ${words});
  fs.renameSync(phoneSays + "-soon", phoneSays);
  while (fs.existsSync(phoneSays)) await new Promise((resolve) => setTimeout(resolve, 5));`;

interface Seen {
  /** What the app asked for. */
  readonly asked: string[];
  /** How often Maestro was started. */
  readonly starts: number;
  /** The process of each iPhone log that was started. */
  readonly logs: number[];
}

/** Runs taps with a stand-in for Maestro. `journey` is one file of taps, unless the test says more. */
async function tapsWith(
  taps: string,
  {
    runner = process.execPath,
    kind = "android",
    watchFirstStart = () => ({
      // Its own tests are in first-start.test.ts.
      stop: () => Promise.resolve("The first start wasn't watched."),
      addPhoneLog: () => Promise.resolve(),
    }),
    isOn = true,
    code = "",
    values = {},
    look = () => undefined,
    limits,
    journey = async (tools) => {
      await tools.taps("smoke/tabs.yaml", values);
    },
  }: {
    runner?: string;
    kind?: keyof typeof phones;
    watchFirstStart?: NonNullable<Phone["watchFirstStart"]>;
    isOn?: boolean | Error;
    /** A code that was texted before the taps. */
    code?: string;
    values?: Record<string, string>;
    /** Sees the folder for proof once the taps ended, before it goes. */
    look?: (folder: string) => void;
    limits?: Parameters<typeof createMaestro>[1];
    journey?: (
      tools: PhoneTools,
      maestro: Maestro,
      /** Stops this journey's world, like a run does, and gives the tools of the next journey. */
      next: () => PhoneTools,
    ) => Promise<void>;
  } = {},
): Promise<Seen> {
  const folder = mkdtempSync(join(tmpdir(), "taps-"));
  const server = createServer((_, reply) => reply.end("{}")).listen(0, "127.0.0.1");
  await once(server, "listening");
  const serverUrl = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  const port = await freePort();
  const relay = createRelay(serverUrl, port);
  const path = process.env.PATH ?? "";
  const maestro = createMaestro("none", limits);
  const startsFile = join(folder, "maestro.starts");
  const logsFile = join(folder, "phone-logs");
  try {
    writeFileSync(
      join(folder, "maestro"),
      standIn(runner, `http://127.0.0.1:${String(port)}`, taps),
    );
    chmodSync(join(folder, "maestro"), 0o755);
    writeFileSync(join(folder, "xcrun"), phoneLogStandIn, { mode: 0o755 });
    process.env.PATH = `${folder}${delimiter}${path}`;
    if (code) writeFileSync(join(folder, "texts"), JSON.stringify({ phone: "+13075550120", code }));
    await relay.open();
    const phone = {
      ...phones[kind]("none", "none"),
      watchFirstStart,
      commitInApp: () => undefined,
      isOn: () => {
        if (isOn instanceof Error) throw isOn;
        return isOn;
      },
      screenshot: (file: string) => {
        writeFileSync(file, "a picture");
      },
      smallPicture: (file: string) => Buffer.from(`small ${readFileSync(file, "utf8")}`),
    };
    const world = {
      serverUrl,
      databaseUrl: "",
      textsFile: join(folder, "texts"),
      emailsFile: join(folder, "emails"),
      serverLog: () => "",
      stop: () => undefined,
    };
    const next = () => {
      maestro.codes();
      rmSync(world.textsFile);
      const after = { ...world, textsFile: join(folder, "next-texts") };
      return phoneTools({ maestro, phone, world: after, relay, proof: join(folder, "next") });
    };
    try {
      await journey(phoneTools({ maestro, phone, world, relay, proof: folder }), maestro, next);
    } finally {
      look(join(folder, "1-smoke-tabs.yaml"));
    }
    return {
      asked: relay.seen.map(({ path: asked }) => asked),
      starts: readFileSync(startsFile, "utf8").length,
      logs: existsSync(logsFile)
        ? readFileSync(logsFile, "utf8").trim().split("\n").map(Number)
        : [],
    };
  } finally {
    process.env.PATH = path;
    await maestro.close();
    await relay.close();
    server.close();
    server.closeAllConnections();
    rmSync(folder, { recursive: true });
  }
}

await test("the server answers the app while the taps run", async () => {
  const { asked } = await tapsWith(
    `const { ok } = await fetch(relay, { signal: AbortSignal.timeout(5000) });
    return ok ? undefined : "no answer";`,
  );
  assert.deepEqual(asked, ["/posted"]);
});

await test("every file of taps uses the same Maestro, until it is closed", async () => {
  const names: string[] = [];
  const { starts } = await tapsWith(`fs.appendFileSync(join(logs, "maestro.log"), file + "\\n");`, {
    journey: async ({ taps }, maestro) => {
      await taps("smoke/tabs.yaml");
      await taps("smoke/home.yaml");
      await maestro.close();
      await taps("smoke/welcome.yaml");
    },
    look: (first) => {
      for (const name of ["1-smoke-tabs", "2-smoke-home", "3-smoke-welcome"])
        names.push(readFileSync(join(first, "..", `${name}.yaml`, "maestro.log"), "utf8"));
    },
  });
  assert.equal(starts, 2);
  // Each folder of proof has only what was logged during its own taps.
  assert.deepEqual(
    names.map((name) => name.replace(/^.*\.maestro\//, "")),
    ["smoke/tabs.yaml\n", "smoke/home.yaml\n", "smoke/welcome.yaml\n"],
  );
  assert.ok(names.every((name) => name.trim().split("\n").length === 1));
});

await test("taps that fail stop the journey, and name their file and Maestro's reason", async () => {
  await assert.rejects(
    tapsWith(`return "App crashed (SIGABRT)";`),
    /smoke\/tabs\.yaml failed\. App crashed \(SIGABRT\)/,
  );
  await assert.rejects(
    tapsWith(`return { isError: true };`),
    /smoke\/tabs\.yaml failed\. Maestro gave no reason/,
  );
});

// Each one has a sign of success in it.
for (const [what, answer] of [
  ["calls itself an error", `{ ...ended(file, env), isError: true }`],
  [
    "says one part failed",
    `text(JSON.stringify({ success: true, results: [{ file, success: false }] }))`,
  ],
  [
    "says the whole failed",
    `text(JSON.stringify({ success: false, results: [{ file, success: true }] }))`,
  ],
  ["ran nothing", `text(JSON.stringify({ success: true, results: [] }))`],
  ["ran other taps", `ended("/other/home.yaml", env)`],
  ["ran taps of the same name in another folder", `ended("/other/smoke/tabs.yaml", env)`],
  [
    "gives an error for a part that passed",
    `text(JSON.stringify({ success: true, results: [{ file, success: true, error: "It broke" }] }))`,
  ],
  [
    "gives an error for a whole that passed",
    `text(JSON.stringify({ success: true, error: "It broke", results: [{ file, success: true }] }))`,
  ],
  [
    "ran more than was asked",
    `text(JSON.stringify({ success: true, results: [{ file, success: true }, { file, success: true }] }))`,
  ],
  ["isn't in the known form", `text("success: true")`],
  ["is empty", `{}`],
] as const) {
  await test(`an answer that ${what} is never a pass`, async () => {
    await assert.rejects(tapsWith(`return ${answer};`), /smoke\/tabs\.yaml failed\./);
  });
}

await test("an answer that was refused too is never a pass", async () => {
  await assert.rejects(
    tapsWith(`return { refused: "It broke", ...ended(file, env) };`),
    (error: Error) => {
      assert.match(error.message, /couldn't start or finish/);
      assert.match(String(error.cause), /Maestro refused what it was asked/);
      return true;
    },
  );
});

await test("an Android phone says why Maestro's helper stopped, however much the app said after it", () => {
  const folder = mkdtempSync(join(tmpdir(), "adb-"));
  const path = process.env.PATH ?? "";
  const start = "12-30 00:25:02.388 13254 13267 E TestRunner: ";
  const log = [
    `${start}failed: grpcServer(dev.mobile.maestro.MaestroDriverService)`,
    `${start}java.io.IOException: Failed to bind to address /127.0.0.1:40229`,
    `${start}\tat io.grpc.netty.NettyServer.start(NettyServer.java:328)`,
    `${start}Caused by: java.net.BindException: Address already in use`,
    ...Array.from({ length: 300 }, () => "12-30 00:25:03.000 1 1 I ReactNativeJS: hello"),
  ];
  try {
    const adb = `#!${process.execPath}
      if (process.argv.includes("logcat")) console.log(${JSON.stringify(log.join("\n"))});`;
    writeFileSync(join(folder, "adb"), adb, { mode: 0o755 });
    process.env.PATH = `${folder}${delimiter}${path}`;
    const said = phones.android("none", "none").whyAppStopped();
    assert.match(said, /Failed to bind to address \/127\.0\.0\.1:40229/);
    assert.match(said, /Caused by: java\.net\.BindException: Address already in use/);
    assert.doesNotMatch(said, /NettyServer\.java/);
  } finally {
    process.env.PATH = path;
    rmSync(folder, { recursive: true });
  }
});

await test("taps that fail say what the screen showed and what the app asked for, without the code", async () => {
  const code = "482913";
  const printed = await printedBy(() =>
    tapsWith(
      `screen.elements = [
        { txt: "That didn’t send.", b: "[0,0][9,9]" },
        { a11y: "Code " + env.CODE },
        { txt: "4", c: [{ txt: "48291" }] },
      ];
      await fetch(relay + "/actions/send-code");
      return "Not there";`,
      { code, values: { CODE: code } },
    ),
  );
  assert.match(printed, /on the screen\nThat didn’t send\.\nCode \[code\]\n---/);
  assert.match(
    printed,
    /during these taps\nGET \/posted\/actions\/send-code at \S+Z, answered 200 after \d+ ms\n/,
  );
  assert.ok(!printed.includes(code));
  assert.ok(!printed.includes("base64"), "A picture taken with a code on hand was printed.");
});

for (const [ending, last] of [
  ["pass", ""],
  ["fail", `return "Not there";`],
] as const) {
  await test(`a code of one journey stays hidden in the next one, when both ${ending}`, async () => {
    // Letters, because the proof also holds a port and folders, and those can have a real code's digits in them.
    const code = "FIRSTHALFLASTHALF";
    const saved: string[] = [];
    // The first taps say nothing and leave half of the code in the log. The next ones say and log all of it.
    const said = `
      const log = join(logs, "maestro.log");
      if (file.endsWith("tabs.yaml")) {
        fs.appendFileSync(log, "Typed FIRSTHALF");
        ${last}
        return;
      }
      fs.appendFileSync(log, "LASTHALF\\nTyped FIRSTHALFLASTHALF\\n");
      fs.writeFileSync(join(logs, "typed-FIRSTHALFLASTHALF.log"), "FIRSTHALFLASTHALF\\n");
      console.error("Late words: FIRSTHALFLASTHALF");
      console.log("Late answer: FIRSTHALFLASTHALF");
      ${last}`;
    const printed = await printedBy(() =>
      tapsWith(said, {
        code,
        journey: async (tools, _, next) => {
          try {
            await tools.taps("smoke/tabs.yaml");
            assert.equal(last, "");
          } catch (error) {
            assert.match(String(error), /Not there/);
          }
          await next().taps("smoke/home.yaml");
        },
        look: (first) => {
          for (const at of [first, join(first, "..", "next")])
            for (const entry of readdirSync(at, { recursive: true, withFileTypes: true }))
              if (entry.isFile())
                saved.push(
                  `${entry.name}: ${readFileSync(join(entry.parentPath, entry.name), "utf8")}`,
                );
        },
      }),
    );
    assert.match(printed, /Late words: \[code\]/);
    assert.match(printed, /Late answer: \[code\]/);
    assert.ok(!printed.includes(code));
    const proof = saved.join("\n");
    assert.match(proof, /maestro\.log: Typed \[code\]\nTyped \[code\]\n/);
    assert.match(proof, /typed-\[code\]\.log: \[code\]/);
    assert.doesNotMatch(proof, /FIRSTHALF|LASTHALF/);
  });
}

await test("a code texted after the last taps of a journey is hidden in the next one", async () => {
  const code = "482913";
  const printed = await printedBy(() =>
    tapsWith(`if (file.endsWith("home.yaml")) console.error("Late words: 482913");`, {
      journey: async (tools, _, next) => {
        await tools.taps("smoke/tabs.yaml");
        writeFileSync(tools.world.textsFile, JSON.stringify({ phone: "+13075550120", code }));
        await next().taps("smoke/home.yaml");
      },
    }),
  );
  assert.match(printed, /Late words: \[code\]/);
});

await test("taps that fail without a code print a picture, made small", async () => {
  const printed = await printedBy(() => tapsWith(`screen = ""; return "Not there";`));
  assert.match(printed, /in base64\nc21hbGwgYSBwaWN0dXJl\n/);
  assert.match(printed, /Maestro's copy of the screen can't be read\./);
});

await test("taps that fail on the iPhone say what its keyboard did", async () => {
  const printed = await printedBy(() =>
    tapsWith(
      `const time = "2026-12-30 01:08:36.510000+0000  localhost QuestingTest[81512]: ";
      const quiet = Array(100).fill(time + "a later line\\n");
      ${phoneLogs(`time + "handleKeyboardChange: resignFirstResponder\\n" + quiet.join("")`)}
      return "Not there";`,
      { kind: "iphone" },
    ),
  );
  assert.match(printed, /what the keyboard did\n01:08:36\.510 iOS TOOK THE KEYBOARD AWAY/);
});

await test("taps that fail on the iPhone say where they went, and Android says nothing of it", async () => {
  const fails = (kind: "iphone" | "android") =>
    printedBy(() =>
      tapsWith(
        `const time = "2026-12-30 01:08:36.510000+0000  localhost maestro-driver-iosUITests-Runner[1]: ";
        const quiet = Array(100).fill(time + "a later line\\n");
        ${kind === "iphone" ? phoneLogs(`time + "(Foundation) Tapping 107.0, 406.0\\n" + quiet.join("")`) : ""}
        return "Not there";`,
        { kind },
      ),
    );
  assert.match(
    await fails("iphone"),
    /where the taps went\n01:08:36\.510 a tap at 107\.0, 406\.0: NO APP GOT IT/,
  );
  assert.doesNotMatch(await fails("android"), /where the taps went/);
});

await test("the iPhone's log is saved for each file of taps, without the code, and then stopped", async () => {
  const code = "482913";
  const saved: string[] = [];
  const { logs } = await tapsWith(phoneLogs(`"Typed 482913 in " + file + "\\nTyped 482"`), {
    kind: "iphone",
    code,
    journey: async ({ taps }) => {
      await taps("smoke/tabs.yaml");
      await taps("smoke/home.yaml");
    },
    look: (first) => {
      for (const name of ["1-smoke-tabs", "2-smoke-home"])
        saved.push(readFileSync(join(first, "..", `${name}.yaml`, "device-simulator.log"), "utf8"));
    },
  });
  assert.deepEqual(
    saved.map((words) => words.replace(/ in .*\.maestro\//, " in ")),
    ["Typed [code] in smoke/tabs.yaml\n", "Typed [code] in smoke/home.yaml\n"],
  );
  assert.equal(logs.length, 2);
  for (const log of logs) assert.throws(() => process.kill(log, 0), /ESRCH/);
});

/** Taps that all work, but a box was left before they did that. They say so, and the phone logs these lines. */
const boxLeft = (log: readonly string[], end = "a later line") => `
  const line = (time, words) => {
    const two = (part) => String(part).padStart(2, "0");
    const clock = [time.getHours(), time.getMinutes(), time.getSeconds()].map(two).join(":");
    const start = "2026-12-30 " + clock + "." + String(time.getMilliseconds()).padStart(3, "0");
    return start + "000+0000  localhost QuestingTest[81512]: (UIKitCore) " + words + "\\n";
  };
  const lines = ${JSON.stringify(log)}.map((words) => line(new Date(Date.now() - 1000), words));
  if ((await fetch(env.BOX_LEFT)).status !== 204) return "no answer";
  if (lines.length === 0) return;
  if (${JSON.stringify(end)}) lines.push(line(new Date(Date.now() + 1000), ${JSON.stringify(end)}));
  ${phoneLogs(`lines.join("")`)}`;

const client = "[com.apple.KeyboardArbiter:Client]";
const lost = "-_teardownExistingDelegate:<RCTUITextField: 0x10a> forSetDelegate:(nil) force:NO";
const byIos = [
  `${client} failedConnection`,
  `${client} handleKeyboardChange: resignFirstResponder`,
  lost,
];
const appFault = /was left before the taps left it.* fault in the app/;

await test("withheld iPhone history stays out of first-start reports, recorder errors and keyboard warnings", async () => {
  for (const broken of [false, true]) {
    for (const withheld of [false, true]) {
      const events: string[] = [];
      const printed = await printedBy(() =>
        tapsWith(boxLeft(byIos), {
          kind: "iphone",
          watchFirstStart: () => ({
            stop: () => {
              events.push("watched");
              if (broken) return Promise.reject(new Error("recorder detail"));
              return Promise.resolve("first-start detail");
            },
            addPhoneLog: () => Promise.resolve(),
          }),
          journey: async ({ taps }, maestro) => {
            if (withheld) maestro.withholdOutput();
            await taps("smoke/tabs.yaml");
            events.push("finished");
          },
        }),
      );
      assert.deepEqual(events, ["watched", "finished"], printed);
      assert.equal(printed.includes(broken ? "recorder detail" : "first-start detail"), !withheld);
      assert.equal(printed.includes("::warning::iOS took the keyboard away"), !withheld);
    }
  }
});

await test("a box that loses its keyboard passes only when the phone's log says iOS took it", async () => {
  const printed = await printedBy(() => tapsWith(boxLeft(byIos), { kind: "iphone" }));
  assert.match(printed, /::warning::iOS took the keyboard away/);
  assert.doesNotMatch(printed, /was left before/);
  // The app closed it, a phone that logged nothing, and a log that stops too early.
  for (const taps of [boxLeft([lost]), boxLeft([]), boxLeft(byIos, "")])
    await assert.rejects(tapsWith(taps, { kind: "iphone" }), appFault);
  // Android has no such log.
  await assert.rejects(tapsWith(boxLeft([])), appFault);
});

await test("an iPhone log that breaks says so, and never makes a left box pass", async () => {
  const kill = `
    const pids = join(__dirname, "phone-logs");
    const wait = () => new Promise((resolve) => setTimeout(resolve, 5));
    // Its whole number, because half of one is another program.
    while (!fs.existsSync(pids) || !fs.readFileSync(pids, "utf8").endsWith("\\n")) await wait();
    const pid = Number(fs.readFileSync(pids, "utf8"));
    process.kill(pid, "SIGKILL");
    // It is there until the run has seen it end.
    const isThere = () => {
      try {
        return process.kill(pid, 0);
      } catch {
        return false;
      }
    };
    while (isThere()) await wait();`;
  const printed = await printedBy(() => tapsWith(kill, { kind: "iphone" }));
  assert.match(printed, /device-simulator\.log stopped too early: it ended with SIGKILL/);
  assert.doesNotMatch(printed, /Error/);
  await assert.rejects(tapsWith(kill + boxLeft([]), { kind: "iphone" }), appFault);
});

await test("taps that found a box left are never tried again, even if Maestro says none was tried", async () => {
  await assert.rejects(
    tapsWith(
      `globalThis.tries = (globalThis.tries ?? 0) + 1;
      if (tries > 1) return;
      if ((await fetch(env.BOX_LEFT)).status !== 204) return "no answer";
      return ${notFound};`,
    ),
    /failed\. .*is not connected/,
  );
});

await test("a watch on the first start that can't begin leaves nothing running", async () => {
  const open = () =>
    process.getActiveResourcesInfo().filter((kind) => /TCPServer|Process/.test(kind)).length;
  let log = 0;
  const watchFirstStart = (folder: string) => {
    // The phone's log must be running by now, or it would end by itself once its folder is gone.
    const started = join(folder, "..", "phone-logs");
    while (!existsSync(started) || !readFileSync(started, "utf8").endsWith("\n"))
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
    log = Number(readFileSync(started, "utf8"));
    throw new Error("No watch");
  };
  const printed = await printedBy(() => tapsWith("", { kind: "iphone", watchFirstStart }));
  assert.match(printed, /couldn't start or finish[^]*No watch/);
  assert.ok(log > 0);
  let isRunning = true;
  try {
    // A log that was left running is stopped here, so it can't keep this test file open.
    process.kill(log, "SIGKILL");
  } catch {
    isRunning = false;
  }
  assert.ok(!isRunning, "The phone's log was left running.");
  // What was closed is gone a moment later, or much later on a busy machine.
  for (const end = Date.now() + 10_000; open() > 0 && Date.now() < end;) await pause(10);
  assert.equal(open(), 0);
});

await test("a box that was left is still known when Maestro had to start again", async () => {
  await assert.rejects(
    tapsWith(
      `globalThis.tries = (globalThis.tries ?? 0) + 1;
      if (tries === 1) return ${notFound};
      ${boxLeft([])}`,
    ),
    appFault,
  );
});

/** An older timer can end during a test, so there may be fewer after it, never more. */
const timers = () => process.getActiveResourcesInfo().filter((kind) => kind === "Timeout").length;

await test("a Maestro that can't start stops the journey, with no timer left behind", async () => {
  const before = timers();
  await assert.rejects(tapsWith("", { runner: "/no/such/program" }), /Maestro couldn't start/);
  assert.ok(timers() <= before);
});

/** Only the first taps have little time. The next ones must work, also on a busy machine. */
const quick = () => {
  let runs = 0;
  return {
    get run() {
      runs += 1;
      return runs === 1 ? 3000 : 60_000;
    },
    look: 60_000,
    close: 200,
  };
};
for (const [what, taps, reason, limits] of [
  ["stops by itself", `if (starts === 1) process.exit(0);`, /stopped by itself/, undefined],
  [
    "refuses",
    `if (starts === 1) return { refused: "No " + env.CODE };`,
    /Maestro refused what it was asked/,
    undefined,
  ],
  // It doesn't close when it is asked to either.
  [
    "takes too long",
    `if (starts === 1) { setInterval(() => undefined, 1000); await new Promise(() => undefined); }`,
    /took longer than 3 seconds/,
    quick,
  ],
] as const) {
  await test(`a Maestro that ${what} fails its taps, and the next taps get a new one`, async () => {
    const before = timers();
    const code = "482913";
    const { starts } = await tapsWith(taps, {
      code,
      ...(limits && { limits: limits() }),
      journey: async (tools) => {
        const printed = await printedBy(() => tools.taps("smoke/tabs.yaml", { CODE: code }));
        assert.match(printed, /couldn't start or finish/);
        assert.match(printed, reason);
        assert.ok(!printed.includes(code));
        await tools.taps("smoke/tabs.yaml");
      },
    });
    assert.equal(starts, 2);
    assert.ok(timers() <= before);
  });
}

for (const [what, ending, reason, limits] of [
  ["stops by itself", "process.exit(0);", /stopped by itself/, undefined],
  ["refuses", `return { refused: "No" };`, /Maestro refused/, undefined],
  ["takes too long", "await new Promise(() => undefined);", /took longer than 3 seconds/, quick],
] as const)
  await test(`a Maestro that ${what} after a tap says where that tap went, unless nothing may be printed`, async () => {
    const fails = (canPublish: boolean) =>
      printedBy(() =>
        tapsWith(
          `const time = "2026-12-30 01:08:36.510000+0000  localhost maestro-driver-iosUITests-Runner[1]: ";
          ${phoneLogs(`time + "(Foundation) Tapping 107.0, 406.0\\n" + (time + "a later line\\n").repeat(100)`)}
          ${ending}`,
          {
            kind: "iphone",
            ...(limits && { limits: limits() }),
            journey: async (tools, maestro) => {
              if (!canPublish) maestro.withholdOutput();
              await tools.taps("smoke/tabs.yaml");
            },
          },
        ),
      );
    const printed = await fails(true);
    assert.match(
      printed,
      /where the taps went\n01:08:36\.510 a tap at 107\.0, 406\.0: NO APP GOT IT/,
    );
    assert.match(printed, reason);
    const withheld = await fails(false);
    assert.doesNotMatch(withheld, /where the taps went/);
    assert.match(withheld, reason);
  });

/** Asks the relay, so each try is counted, then fails with `words` until try `good`. */
const failsUntil = (good: number, words: string) => `
  globalThis.tries = (globalThis.tries ?? 0) + 1;
  await fetch(relay + "?" + tries);
  if (tries < ${String(good)}) return ${words};`;

await test("taps are tried once more when Maestro didn't find a phone that is on, and only then", async () => {
  assert.equal((await tapsWith(failsUntil(2, notFound))).asked.length, 2);
  await assert.rejects(tapsWith(failsUntil(3, notFound)), /failed\. .*is not connected/);
  // A phone that stopped, and any failure after that, still end the journey at once.
  await assert.rejects(tapsWith(failsUntil(2, notFound), { isOn: false }), /failed/);
  // Nor when the list of phones can't be read. The taps' own error is still the one that shows.
  await assert.rejects(
    tapsWith(failsUntil(2, notFound), { isOn: new Error("No list.") }),
    /smoke\/tabs\.yaml failed\. .*is not connected/,
  );
  await assert.rejects(tapsWith(failsUntil(2, `"Assertion is false"`)), /failed/);
  // Taps that had started never run twice, even when the phone got lost during them.
  await assert.rejects(tapsWith(failsUntil(2, `"Device with id none is not connected"`)), /failed/);
});

/** Everything the run prints to its public log while `work` runs, and what it threw. */
async function printedBy(work: () => Promise<unknown>): Promise<string> {
  let printed = "";
  const kept = [process.stdout, process.stderr].map((output) => {
    const write = output.write.bind(output);
    // Still written, because the test runner reports through the same output.
    return mock.method(output, "write", (words: string | Uint8Array) => {
      printed += String(words);
      return write(words);
    });
  });
  try {
    await work();
  } catch (error) {
    // With its cause, as the run prints it.
    printed += inspect(error);
  } finally {
    for (const { mock: write } of kept) write.restore();
  }
  return printed;
}

/** A Maestro that shows the code everywhere it can: in both outputs, its answer, a log and a log's name. */
const showsCode = (error: string) => `
  const code = env.CODE;
  fs.writeFileSync(join(logs, "maestro.log"), "Input text " + code + "\\n");
  fs.writeFileSync(join(logs, "typed-" + code + ".log"), "");
  fs.appendFileSync(join(logs, "typed-" + code + ".log"), "x\\n");
  console.log("Said " + code);
  process.stderr.write("Typing " + code.slice(0, 3));
  await new Promise((resolve) => setTimeout(resolve, 50));
  process.stderr.write(code.slice(3) + " now\\n");
  // The last words come before the answer.
  await new Promise((resolve) => setTimeout(resolve, 50));
  return ${error};`;

for (const [ending, error] of [
  ["work", "undefined"],
  ["fail", `"No " + code + " on the screen"`],
] as const) {
  await test(`a sign-in code stays out of the log and the proof when the taps ${ending}`, async () => {
    const code = "482913";
    let proof = "";
    let files: string[] = [];
    const look = (folder: string) => {
      files = globSync("*", { cwd: folder }).sort();
      proof = files.map((name) => readFileSync(join(folder, name), "utf8")).join("\n");
    };
    const printed = await printedBy(() =>
      tapsWith(showsCode(error), { code, values: { CODE: code }, look }),
    );
    // The hidden words are there, so the code reached Maestro and was found.
    assert.match(printed, /Typing \[code\] now/);
    assert.match(printed, /Said \[code\]/);
    assert.match(proof, /"CODE":"\[code\]"/);
    assert.match(proof, /Input text \[code\]/);
    if (ending === "fail") assert.match(printed, /failed\. No \[code\] on the screen/);
    assert.ok(!`${printed}${proof}${files.join()}`.includes(code));
    // No picture is left.
    const always = ["answer.json", "maestro.log", "typed-[code].log"];
    assert.deepEqual(files, ending === "fail" ? [...always, "screen.json"].sort() : always);
  });
}

await test("taps that fail and were given no code keep their picture", async () => {
  let pictures: string[] = [];
  const look = (folder: string) => (pictures = globSync("*.png", { cwd: folder }));
  await printedBy(() =>
    tapsWith(`return "Not there";`, { code: "482913", values: { CODE: "Afton" }, look }),
  );
  assert.deepEqual(pictures, ["screen.png"]);
});

interface Screen {
  readonly width: number;
  readonly height: number;
}

/** A screenshot like the phones save, with every way a PNG can pack a row. */
function png({ width, height }: Screen, shade: (x: number, y: number) => number): Buffer {
  const rowBytes = width * 4;
  const pixels = Buffer.alloc(height * rowBytes, 255);
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1)
      pixels.fill(shade(x, y), y * rowBytes + x * 4, y * rowBytes + x * 4 + 3);
  const at = (x: number, y: number) => (x < 0 || y < 0 ? 0 : (pixels[y * rowBytes + x] ?? 0));
  const packed = Buffer.alloc(height * (rowBytes + 1));
  for (let y = 0; y < height; y += 1) {
    const filter = y % 5;
    packed[y * (rowBytes + 1)] = filter;
    for (let x = 0; x < rowBytes; x += 1) {
      const [left, up, corner] = [at(x - 4, y), at(x, y - 1), at(x - 4, y - 1)];
      const nearest = [left, up, corner].sort(
        (a, b) => Math.abs(left + up - corner - a) - Math.abs(left + up - corner - b),
      )[0];
      const guess = [0, left, up, (left + up) >> 1, nearest][filter] ?? 0;
      packed[y * (rowBytes + 1) + 1 + x] = (at(x, y) - guess) & 255;
    }
  }
  const part = (name: string, data: Buffer) => {
    const named = Buffer.concat([Buffer.from(name), data]);
    const [size, check] = [Buffer.alloc(4), Buffer.alloc(4)];
    size.writeUInt32BE(data.length);
    check.writeUInt32BE(crc32(named));
    return Buffer.concat([size, named, check]);
  };
  const about = Buffer.alloc(13);
  about.writeUInt32BE(width, 0);
  about.writeUInt32BE(height, 4);
  about.set([8, 6, 0, 0, 0], 8);
  const packedParts = deflateSync(packed);
  return Buffer.concat([
    Buffer.from("\x89PNG\r\n\x1a\n", "latin1"),
    part("IHDR", about),
    part("IDAT", packedParts.subarray(0, 100)),
    part("IDAT", packedParts.subarray(100)),
    part("IEND", Buffer.alloc(0)),
  ]);
}

/** Watches a stand-in for the phone that shows these three screens. */
async function watch(phone: keyof typeof phones, screens: readonly Buffer[]) {
  const folder = mkdtempSync(join(tmpdir(), "watch-"));
  const left = [...screens];
  try {
    const tools = phoneTools({
      maestro: createMaestro("none"),
      phone: {
        ...phones[phone]("none", "none"),
        commitInApp: () => undefined,
        screenshot: (file) => {
          writeFileSync(file, left.shift() ?? "");
        },
      },
      world: {
        serverUrl: "",
        databaseUrl: "",
        textsFile: "",
        emailsFile: "",
        serverLog: () => "",
        stop: () => undefined,
      },
      relay: createRelay("http://127.0.0.1:1", 1),
      proof: folder,
    });
    return await tools.watchForMovement("home");
  } finally {
    rmSync(folder, { recursive: true });
  }
}

// The real sizes, much narrower. The bar is what each phone itself draws at the top.
for (const [phone, height, bar] of [
  ["android", 1920, 63],
  ["iphone", 2622, 186],
] as const) {
  await test(`the ${phone}'s clock and signal don't count as movement, and Home's sky does`, async () => {
    const screen = { width: 12, height };
    // The clock is on the left and the signal on the right. Both reach the bar's last row.
    const home = ({ clock = 0, signal = 0, sky = 0, skyAt = 800 } = {}) =>
      png(screen, (x, y) => {
        if (y < bar) return x < 4 ? clock : x > 8 ? signal : 200;
        return y === skyAt && x === 5 ? sky : (x * 7 + y) % 251;
      });
    // Android's failed run on PR 324: the signal changed first, then the clock.
    const statusOnly = [home(), home({ signal: 90 }), home({ signal: 90, clock: 90 })];
    const moving = [home({ sky: 1 }), home({ sky: 2 }), home({ sky: 3 })];
    const [skyAt, clock] = [Math.ceil(height * phones[phone]("", "").statusBar), 90];
    const highest = [1, 2, 3].map((sky) => home({ sky, skyAt }));
    const stopped = [home({ sky: 1 }), home({ sky: 2 }), home({ sky: 2, clock })];
    assert.deepEqual(
      await Promise.all([statusOnly, moving, highest, stopped].map((all) => watch(phone, all))),
      [
        [false, false],
        [true, true],
        [true, true],
        // A clock that changes can't hide a sky that stopped.
        [true, false],
      ],
    );
  });
}

await test("a picture that can't be read stops the journey, so it never counts as still", () => {
  const whole = png({ width: 4, height: 10 }, (x, y) => x * y);
  assert.deepEqual([...readPng(whole).bytes.subarray(-4)], [27, 27, 27, 255]);
  assert.throws(() => readPng(Buffer.from("")), /isn't a PNG/);
  const palette = Buffer.from(whole);
  palette[25] = 3;
  assert.throws(() => readPng(palette), /can't be read: color 3, 8 bits/);
  const taller = Buffer.from(whole);
  taller.writeUInt32BE(11, 20);
  assert.throws(() => readPng(taller), /isn't complete/);
});
