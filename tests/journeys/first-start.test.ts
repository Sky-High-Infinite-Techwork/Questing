import assert from "node:assert/strict";
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";

import { type Ask, type FirstStart, firstStartFile, watchFirstStart } from "./first-start.ts";
import { createMaestro } from "./maestro.ts";
import { phoneTools, type PhoneTools } from "./phone-journey.ts";
import { phones } from "./phones.ts";
import { createRelay } from "./relay.ts";

const asking = "Getting device orientation\n";
const lost =
  "testHttpServer : Failed to get list of active applications: Accessibility error kAXErrorIPCTimeout\nDetected running apps: []\nDevice orientation is 1\n";

/** A Mac that is on, with a home screen that is stuck in its main thread. */
const mac: Ask = (program, ...words) => {
  const [first = ""] = words;
  if (program === "sysctl") return Promise.resolve("{ 312.40 200.10 90.00 }\n");
  if (program === "ps")
    return Promise.resolve(
      "  77 98.0 R /usr/libexec/mds\n 4321  0.1 S /Runtimes/iOS.simruntime/SpringBoard.app/SpringBoard\n",
    );
  if (program === "sudo")
    return Promise.resolve(
      [
        // The shape of a real report, from a trial on GitHub's Mac.
        "Date/Time:        2026-12-29 22:50:28.986 +0000",
        `Process:          SpringBoard [${words[2] ?? ""}]`,
        "",
        '  Thread 0x1bc2    DispatchQueue "com.apple.main-thread"(1)    10 samples (1-10)',
        "  10  start + 6992 (dyld + 132324) [0x104d244e4]",
        "    10  stuckHere + 20 (SpringBoard + 45284) [0x104c4f0e4]",
        "",
        '  Thread 0x2ab8    DispatchQueue "com.apple.root.utility-qos"(10)    1 sample (10)',
        "  1  somethingElse + 1 (SpringBoard + 42325) [0x2378c9555]",
      ].join("\n"),
    );
  return Promise.resolve(first === "simctl" ? "the home screen's own words\n" : "");
};

async function watched(work: (say: (words: string) => void) => Promise<void>, run = mac) {
  const folder = mkdtempSync(join(tmpdir(), "first-start-"));
  try {
    const watch = watchFirstStart("none", folder, folder, {
      run,
      firstLook: 40,
      nextLook: 40,
      check: 5,
    });
    mkdirSync(join(folder, "deep"));
    await work((words) => {
      appendFileSync(join(folder, "deep", "xctest_runner_1.log"), words);
    });
    const ending = await watch.stop();
    await watch.addPhoneLog();
    return { ending, written: readFileSync(join(folder, firstStartFile), "utf8") };
  } finally {
    rmSync(folder, { recursive: true });
  }
}

await test("a phone that never answers leaves behind what its home screen was doing", async () => {
  const { ending, written } = await watched(async (say) => {
    say(asking);
    await pause(200);
    say(lost);
  });
  assert.match(ending, /never said which apps are open.*issue 373/);
  assert.match(written, /no answer yet after/);
  assert.match(written, /load \{ 312\.40/);
  assert.match(written, /home screen: 4321 {2}0\.1 S/);
  assert.match(
    written,
    /22:50:28[^\n]*\n[^\n]*main-thread[^\n]*\n[^\n]*start[^\n]*\n {4}10 {2}stuckHere/,
  );
  assert.ok(!written.includes("somethingElse"), "Only the main thread is worth reading.");
  assert.match(written, /what the home screen logged\nthe home screen's own words/);
});

await test("a phone that answers in time is never looked at", async () => {
  const { ending, written } = await watched(async (say) => {
    say(`${asking}Detected running apps: ["one"]\n`);
    await pause(100);
  });
  assert.match(ending, /said which apps are open after about 0 s/);
  assert.ok(!written.includes("no answer yet"));
});

await test("a look that hangs doesn't change when the answer was heard", async () => {
  const hangs: Ask = async (program, ...words) => {
    if (program === "sudo") await pause(400);
    return mac(program, ...words);
  };
  const { ending, written } = await watched(async (say) => {
    // The helper's own times, as in a trial where the home screen was frozen for 40 s.
    say(`2026-12-29 21:38:39.240013+0000 Runner[7461:28825] request: POST /deviceInfo\n${asking}`);
    await pause(100);
    say('2026-12-29 21:39:22.122376+0000 Runner[7461:27946] Detected running apps: ["one"]\n');
  }, hangs);
  assert.match(ending, /said which apps are open after about 43 s/);
  assert.match(written, /stuckHere/, "The look that was still going is kept.");
});

await test("without the helper's times, a hanging look still isn't counted", async () => {
  const hangs: Ask = async (program, ...words) => {
    if (program === "sudo") await pause(1500);
    return mac(program, ...words);
  };
  const { ending } = await watched(async (say) => {
    say(asking);
    await pause(100);
    say(lost);
  }, hangs);
  assert.match(ending, /gave up after about 0 s/);
});

await test("the home screen's log is asked for the time of the lookup only", async () => {
  let asked: string[] = [];
  await watched(
    async (say) => {
      say(`2026-12-29 21:36:26.630118+0000 Runner request: POST /deviceInfo\n${asking}`);
      await pause(50);
      say(`2026-12-29 21:37:40.781419+0000 Runner Detected running apps: []\n${lost}`);
    },
    (program, ...words) => {
      if (program === "xcrun") asked = words;
      return mac(program, ...words);
    },
  );
  const at = (time: string) => `@${String(Math.round(Date.parse(time) / 1000))}`;
  assert.equal(asked[asked.indexOf("--start") + 1], at("2026-12-29T21:35:56.630Z"));
  assert.equal(asked[asked.indexOf("--end") + 1], at("2026-12-29T21:37:50.781Z"));
});

await test("a start that ends early says how far it got", async () => {
  assert.match((await watched(() => Promise.resolve())).ending, /never asked/);
  const { ending } = await watched((say) => {
    say(asking);
    return Promise.resolve();
  });
  assert.match(ending, /Maestro stopped after about 0 s/);
});

await test("a look that goes wrong is written down and never thrown", async () => {
  const broken = () => Promise.reject(new Error("no such Mac"));
  const folder = mkdtempSync(join(tmpdir(), "first-start-"));
  try {
    const watch = watchFirstStart("none", folder, folder, { run: broken, firstLook: 0, check: 5 });
    appendFileSync(join(folder, "xctest_runner_1.log"), asking);
    await pause(50);
    assert.match(await watch.stop(), /A look at the phone failed: Error: no such Mac/);
  } finally {
    rmSync(folder, { recursive: true });
  }
});

/** Runs taps on a stand-in for Maestro, and gives back what the run printed and saved. */
async function tapsWith(
  /** What the stand-in does. Without it, there is no Maestro to start. */
  maestro: string | undefined,
  watchFirstStart: (out: string, logs: string) => FirstStart,
  work: (taps: PhoneTools["taps"], folder: string) => Promise<void>,
): Promise<string> {
  const folder = mkdtempSync(join(tmpdir(), "first-start-"));
  const path = process.env.PATH ?? "";
  const open = createMaestro("none");
  let printed = "";
  const kept = (["info", "error"] as const).map((kind) =>
    mock.method(console, kind, (words: string) => (printed += `${words}\n`)),
  );
  try {
    const standIn = `#!${process.execPath}
      const fs = require("node:fs");
      const log = require("node:path").join(process.env.XDG_STATE_HOME, "xctest_runner_1.log");
      fs.appendFileSync(${JSON.stringify(join(folder, "starts"))}, "x");
      const run = async (file) => { ${maestro ?? ""} };
      require("node:readline").createInterface(process.stdin).on("line", async (line) => {
        const { id, method, params } = JSON.parse(line);
        if (id === undefined) return;
        const file = params.arguments?.files?.[0];
        const error = method === "initialize" ? undefined : await run(file);
        const text = JSON.stringify({ success: !error, results: [{ file, success: !error, error }] });
        console.log(JSON.stringify({ id, result: { content: [{ type: "text", text }] } }));
      });`;
    if (maestro !== undefined) writeFileSync(join(folder, "maestro"), standIn, { mode: 0o755 });
    process.env.PATH = folder;
    const { taps } = phoneTools({
      maestro: open,
      phone: { ...phones.iphone("none", "none"), commitInApp: () => undefined, watchFirstStart },
      world: {
        serverUrl: "",
        databaseUrl: "",
        textsFile: join(folder, "texts"),
        emailsFile: join(folder, "emails"),
        serverLog: () => "",
        serverLater: () => Promise.reject(new Error("There is no later server here.")),
        stop: () => undefined,
      },
      relay: createRelay("http://127.0.0.1:1", 1),
      proof: folder,
    });
    await work(taps, folder);
    return printed;
  } finally {
    for (const { mock: spy } of kept) spy.restore();
    process.env.PATH = path;
    await open.close();
    rmSync(folder, { recursive: true });
  }
}

await test("a lost phone still fails the journey, is started only once, and shows why in the log", async () => {
  let watches = 0;
  // Maestro as it was in the failed runs: its helper asks, hears nothing, and gives up.
  const loses = `
    fs.writeFileSync(log, ${JSON.stringify(asking)});
    await new Promise((resolve) => setTimeout(resolve, 300));
    fs.appendFileSync(log, ${JSON.stringify(lost)});
    return "The phone is lost";`;
  const watch = (out: string, logs: string) => {
    watches += 1;
    return watchFirstStart("none", out, logs, { run: mac, firstLook: 40, nextLook: 40, check: 5 });
  };
  const printed = await tapsWith(loses, watch, async (taps, folder) => {
    await assert.rejects(taps("smoke/tabs.yaml"), /smoke\/tabs\.yaml failed/);
    assert.equal(readFileSync(join(folder, "starts"), "utf8"), "x");
    // Only the first start loses the phone, so later ones aren't watched.
    await assert.rejects(taps("smoke/tabs.yaml"), /failed/);
    assert.equal(watches, 1);
  });
  assert.match(printed, /never said which apps are open/);
  assert.match(printed, /stuckHere/);
  assert.match(printed, /the home screen's own words/);
});

const code = "482913";
const breaks = () => Promise.reject(new Error("the recorder broke"));
const recorders: Record<string, (out: string, logs: string) => FirstStart> = {
  "that saw a code": (out, logs) =>
    watchFirstStart("none", out, logs, { run: () => Promise.resolve(`the phone logged ${code}`) }),
  // A folder in the file's place can't be written or read, even by a test that runs as root.
  "that can't save": (out, logs) => {
    mkdirSync(join(out, firstStartFile));
    return watchFirstStart("none", out, logs, { run: mac });
  },
  "that breaks when it stops": () => ({ stop: breaks, addPhoneLog: breaks }),
  "that breaks on the phone's log": () => ({
    stop: () => Promise.resolve("stopped"),
    addPhoneLog: breaks,
  }),
};
const endings = [
  { name: "good taps", maestro: "", fails: undefined },
  { name: "failed taps", maestro: `return "Not there";`, fails: /smoke\/tabs\.yaml failed/ },
  { name: "a Maestro that can't start", maestro: undefined, fails: /couldn't start or finish/ },
];
for (const [how, recorder] of Object.entries(recorders))
  for (const { name, maestro, fails } of endings)
    await test(`a recorder ${how} changes nothing about ${name}, and codes stay hidden`, async () => {
      let saved = "";
      const watch = (out: string, logs: string) => {
        writeFileSync(join(logs, "maestro.log"), `typed ${code}\n`);
        return recorder(out, logs);
      };
      const printed = await tapsWith(maestro, watch, async (taps, folder) => {
        const text = { kind: "code", phone: "+13075550100", code };
        writeFileSync(join(folder, "texts"), JSON.stringify(text));
        if (fails === undefined) await taps("smoke/tabs.yaml");
        else await assert.rejects(taps("smoke/tabs.yaml"), fails);
        const out = join(folder, "1-smoke-tabs.yaml");
        for (const entry of readdirSync(out, { withFileTypes: true }))
          if (entry.isFile()) saved += readFileSync(join(out, entry.name), "utf8");
      });
      assert.match(saved, /typed \[code\]/);
      assert.ok(!`${saved}${printed}`.includes(code), "No code is saved or printed.");
      // Good taps never ask for the phone's log, so that one has nothing to break on.
      const isBroken = how !== "that saw a code" && !(how.endsWith("log") && fails === undefined);
      assert.equal(/The recording of the first start (broke|can't)/.test(printed), isBroken);
    });
