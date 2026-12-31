import assert from "node:assert/strict";
import { chmodSync, globSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { mock, test } from "node:test";
import { crc32, deflateSync } from "node:zlib";

import { phoneTools } from "./phone-journey.ts";
import { phones } from "./phones.ts";
import { readPng } from "./pixels.ts";
import { createRelay, relayPort } from "./relay.ts";
import { freePort } from "./wait.ts";

const notFound = "Device none was requested, but it is not connected.";

/** Runs one file of taps with a stand-in for Maestro, which asks the relay like the app would. */
async function tapsWith(
  standIn: (relayUrl: string) => string,
  {
    kind = "iphone",
    runner = process.execPath,
    isOn = true,
    code = "",
    values = {},
    look = () => undefined,
  }: {
    kind?: keyof typeof phones;
    runner?: string;
    isOn?: boolean;
    /** A code that was texted before the taps. */
    code?: string;
    values?: Record<string, string>;
    /** Sees the folder for proof once the taps ended, before it goes. */
    look?: (folder: string) => void;
  } = {},
) {
  const folder = mkdtempSync(join(tmpdir(), "taps-"));
  const server = createServer((_, reply) => reply.end("{}")).listen(0, "127.0.0.1");
  await once(server, "listening");
  const serverUrl = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  const port = await freePort();
  const relay = createRelay(serverUrl, port);
  const path = process.env.PATH ?? "";
  try {
    const script = `#!${runner}\n${standIn(`http://127.0.0.1:${String(port)}/posted`)}`;
    writeFileSync(join(folder, "maestro"), script);
    chmodSync(join(folder, "maestro"), 0o755);
    process.env.PATH = `${folder}${delimiter}${path}`;
    if (code) writeFileSync(join(folder, "texts"), JSON.stringify({ phone: "+13075550120", code }));
    await relay.open();
    const phone = {
      ...phones[kind]("none", "none"),
      commitInApp: () => undefined,
      isOn: () => isOn,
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
    const tools = phoneTools({ device: "none", phone, world, relay, proof: folder });
    try {
      await tools.taps("smoke/tabs.yaml", values);
    } finally {
      look(join(folder, "1-smoke-tabs.yaml"));
    }
    return relay.seen.map(({ path: asked }) => asked);
  } finally {
    process.env.PATH = path;
    await relay.close();
    server.close();
    server.closeAllConnections();
    rmSync(folder, { recursive: true });
  }
}

await test("the server answers the app while the taps run", async () => {
  const asked = await tapsWith(
    (url) => `fetch("${url}", { signal: AbortSignal.timeout(5000) })
      .then(({ ok }) => process.exit(ok ? 0 : 1), () => process.exit(1));`,
  );
  assert.deepEqual(asked, ["/posted"]);
});

await test("taps that fail stop the journey, and name their file and Maestro's reason", async () => {
  const report = `<testsuites><failure>App crashed (SIGABRT)</failure></testsuites>`;
  await assert.rejects(
    tapsWith(
      () => `const file = process.argv[process.argv.indexOf("--output") + 1];
        require("node:fs").writeFileSync(file, "${report}");
        process.exit(1);`,
    ),
    /smoke\/tabs\.yaml failed\. App crashed \(SIGABRT\)/,
  );
  await assert.rejects(
    tapsWith(() => "process.exit(1);"),
    /smoke\/tabs\.yaml failed\. Maestro gave no reason/,
  );
});

await test("Maestro's helper gets a port on Android that nothing else on the phone can be given", async () => {
  const portOn = async (kind: keyof typeof phones) => {
    let words: string[] = [];
    await tapsWith(
      () => `const out = process.argv[process.argv.indexOf("--test-output-dir") + 1];
        require("node:fs").writeFileSync(out + "/words", JSON.stringify(process.argv));`,
      {
        kind,
        look: (folder) => {
          words = JSON.parse(readFileSync(join(folder, "words"), "utf8")) as string[];
        },
      },
    );
    const at = words.indexOf("--driver-host-port");
    return at === -1 ? undefined : Number(words[at + 1]);
  };
  const port = (await portOn("android")) ?? 0;
  // Below 1024 only the system may listen. From 32768 up, Android gives ports to its own connections.
  assert.ok(port >= 1024 && port < 32768, `Maestro was given port ${String(port)}.`);
  assert.notEqual(port, relayPort);
  // The iPhone shares this machine's ports, so there Maestro's own pick is free for its helper too.
  assert.equal(await portOn("iphone"), undefined);
});

await test("a Maestro that never got to the taps says why, not where in its own code", async () => {
  const why =
    "Maestro Android driver did not start up in time on emulator [ none ] (driver port 40229)";
  await assert.rejects(
    tapsWith(
      () => `console.error(${JSON.stringify(`args: 1\n\n${why}\n\nThe stack trace was:\nmaestro.Late: ${why}\n\tat maestro.Android`)});
        process.exitCode = 1;`,
    ),
    { message: `The taps in .maestro/smoke/tabs.yaml failed. ${why}` },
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
      (url) => `
        const fs = require("node:fs");
        const { dirname, join } = require("node:path");
        const out = dirname(process.argv[process.argv.indexOf("--output") + 1]);
        const steps = join(out, "2026-12-27", "log-in", "screen-hierarchy");
        fs.mkdirSync(steps, { recursive: true });
        const save = (step, ...children) =>
          fs.writeFileSync(join(steps, "step-" + step + "-assertCondition.json"), JSON.stringify({ children }));
        save("009", { attributes: { text: "An earlier screen" } });
        save(
          "010",
          { attributes: { text: "That didn’t send." } },
          { attributes: { accessibilityText: "Code ${code}" } },
          { attributes: { text: "4" }, children: [{ attributes: { text: "48291" } }] },
        );
        fs.writeFileSync(join(out, "screen.png"), "a picture");
        fetch("${url}/actions/send-code").then(() => (process.exitCode = 1));`,
      { code, values: { CODE: code } },
    ),
  );
  assert.match(printed, /on the screen\nThat didn’t send\.\nCode \[code\]\n/);
  assert.match(
    printed,
    /during these taps\nGET \/posted\/actions\/send-code at \S+Z, answered 200 after \d+ ms\n/,
  );
  assert.ok(!printed.includes(code));
  assert.ok(!printed.includes("base64"), "A picture taken with a code on hand was printed.");
});

await test("taps that fail without a code print the last picture, made small", async () => {
  const printed = await printedBy(() =>
    tapsWith(
      () => `
        const { dirname, join } = require("node:path");
        const out = dirname(process.argv[process.argv.indexOf("--output") + 1]);
        require("node:fs").writeFileSync(join(out, "screen.png"), "a picture");
        process.exitCode = 1;`,
    ),
  );
  assert.match(printed, /in base64\nc21hbGwgYSBwaWN0dXJl\n/);
  assert.match(printed, /Maestro didn't save the screen\./);
});

await test("taps that fail on the iPhone say what its keyboard did", async () => {
  const printed = await printedBy(() =>
    tapsWith(
      () => `
        const { dirname, join } = require("node:path");
        const out = dirname(process.argv[process.argv.indexOf("--output") + 1]);
        const time = "2026-12-30 01:08:36.510000+0000  localhost QuestingTest[81512]: ";
        const quiet = Array(100).fill(time + "a later line");
        const log = [time + "handleKeyboardChange: resignFirstResponder", ...quiet].join("\\n");
        require("node:fs").writeFileSync(join(out, "device-simulator.log"), log);
        process.exitCode = 1;`,
    ),
  );
  assert.match(printed, /what the keyboard did\n01:08:36\.510 iOS TOOK THE KEYBOARD AWAY/);
});

/**
 * A Maestro whose taps all work, but a box was left before it did that. It says so like the taps do, and saves
 * the phone's log. It saves none of its own.
 */
const boxLeft = (log: readonly string[], end = "a later line") => `
  const { dirname, join } = require("node:path");
  const out = dirname(process.argv[process.argv.indexOf("--output") + 1]);
  const line = (time, words) => {
    const two = (part) => String(part).padStart(2, "0");
    const clock = [time.getHours(), time.getMinutes(), time.getSeconds()].map(two).join(":");
    const start = "2026-12-30 " + clock + "." + String(time.getMilliseconds()).padStart(3, "0");
    return start + "000+0000  localhost QuestingTest[81512]: (UIKitCore) " + words;
  };
  const lines = ${JSON.stringify(log)}.map((words) => line(new Date(Date.now() - 1000), words));
  const url = process.argv.find((word) => word.startsWith("BOX_LEFT=")).slice(9);
  fetch(url).then(({ status }) => {
    if (status !== 204) process.exitCode = 1;
    if (lines.length === 0) return;
    if (${JSON.stringify(end)}) lines.push(line(new Date(Date.now() + 1000), ${JSON.stringify(end)}));
    require("node:fs").writeFileSync(join(out, "device-simulator.log"), lines.join("\\n"));
  });`;

await test("a box that loses its keyboard passes only when the phone's log says iOS took it", async () => {
  const client = "[com.apple.KeyboardArbiter:Client]";
  const resigned = `${client} handleKeyboardChange: resignFirstResponder`;
  const lost = "-_teardownExistingDelegate:<RCTUITextField: 0x10a> forSetDelegate:(nil) force:NO";
  const byIos = [`${client} failedConnection`, resigned, lost];
  const printed = await printedBy(() => tapsWith(() => boxLeft(byIos)));
  assert.match(printed, /::warning::iOS took the keyboard away/);
  const fault = /was left before the taps left it.* fault in the app/;
  // The app closed it, Android has no such log, and a log that stops too early.
  for (const maestro of [boxLeft([lost]), boxLeft([]), boxLeft(byIos, "")])
    await assert.rejects(
      tapsWith(() => maestro),
      fault,
    );
});

await test("a box that was left is still known when Maestro had to start again", async () => {
  await assert.rejects(
    tapsWith(
      () => `
        const fs = require("node:fs");
        if (!fs.existsSync(__filename + ".started")) {
          fs.writeFileSync(__filename + ".started", "");
          console.error("${notFound}");
          process.exit(1);
        }
        ${boxLeft([])}`,
    ),
    /was left before the taps left it/,
  );
});

await test("a Maestro that can't start stops the journey, with no timer left behind", async () => {
  const timers = () => process.getActiveResourcesInfo().filter((kind) => kind === "Timeout").length;
  const before = timers();
  await assert.rejects(
    tapsWith(() => "", { runner: "/no/such/program" }),
    /Maestro couldn't start/,
  );
  assert.equal(timers(), before);
});

/** A Maestro that asks the relay, so each start is counted, then says `words` and fails until start `good`. */
const failsUntil = (good: number, words: string) => (url: string) => `
  const fs = require("node:fs");
  const file = __filename + ".starts";
  const start = (fs.existsSync(file) ? Number(fs.readFileSync(file, "utf8")) : 0) + 1;
  fs.writeFileSync(file, String(start));
  fetch("${url}?" + start).then(() => {
    if (start >= ${String(good)}) return;
    console.error("${words}");
    process.exitCode = 1;
  });`;

await test("a Maestro that didn't find a phone that is on starts once more, and only then", async () => {
  assert.equal((await tapsWith(failsUntil(2, notFound))).length, 2);
  await assert.rejects(
    tapsWith(failsUntil(3, notFound)),
    /smoke\/tabs\.yaml failed\. Device none was requested, but it is not connected\.$/,
  );
  // A phone that stopped, and any failure after that, still end the journey at once.
  await assert.rejects(tapsWith(failsUntil(2, notFound), { isOn: false }), /failed/);
  await assert.rejects(tapsWith(failsUntil(2, "Assertion is false")), /failed/);
});

await test("taps that had started never run twice, whatever Maestro says", async () => {
  let starts = "";
  await assert.rejects(
    tapsWith(
      () => `
        const fs = require("node:fs");
        const report = process.argv[process.argv.indexOf("--output") + 1];
        fs.appendFileSync(require("node:path").join(report, "../starts"), "1");
        fs.writeFileSync(report, "<failure>The phone went away</failure>");
        console.error("${notFound}");
        process.exitCode = 1;`,
      { look: (folder) => (starts = readFileSync(join(folder, "starts"), "utf8")) },
    ),
    /smoke\/tabs\.yaml failed\. The phone went away$/,
  );
  assert.equal(starts, "1");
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
    printed += String(error);
  } finally {
    for (const { mock: write } of kept) write.restore();
  }
  return printed;
}

/** A Maestro that shows the code everywhere it can: in both outputs, its report, a log and a picture. */
const showsCode = (status: number) => () => `
  const fs = require("node:fs");
  const { dirname, join } = require("node:path");
  const code = process.argv.find((word) => word.startsWith("CODE=")).slice(5);
  const report = process.argv[process.argv.indexOf("--output") + 1];
  fs.writeFileSync(report, "<failure>No " + code + " on the screen</failure>");
  fs.writeFileSync(join(dirname(report), "maestro.log"), "Input text " + code);
  fs.writeFileSync(join(dirname(report), "step-006-inputText-" + code + ".json"), "{}");
  fs.writeFileSync(join(dirname(report), "screen.png"), "a picture");
  console.error("Typed " + code);
  process.stdout.write("Typing " + code.slice(0, 3));
  setTimeout(() => {
    process.stdout.write(code.slice(3) + " now");
    process.exitCode = ${String(status)};
  }, 50);`;

for (const [ending, status] of [
  ["work", 0],
  ["fail", 1],
] as const) {
  await test(`a sign-in code stays out of the log and the proof when the taps ${ending}`, async () => {
    const code = "482913";
    let proof = "";
    let files: string[] = [];
    const look = (folder: string) => {
      files = globSync("*", { cwd: folder }).sort();
      proof = ["report.xml", "maestro.log"]
        .map((name) => readFileSync(join(folder, name), "utf8"))
        .join("\n");
    };
    const printed = await printedBy(() =>
      tapsWith(showsCode(status), { code, values: { CODE: code }, look }),
    );
    // The hidden words are there, so the code reached Maestro and was found.
    assert.match(printed, /Typing \[code\] now/);
    assert.match(printed, /Typed \[code\]/);
    assert.match(proof, /No \[code\] on the screen[^]*Input text \[code\]/);
    if (status !== 0) assert.match(printed, /failed\. No \[code\] on the screen/);
    assert.ok(!`${printed}${proof}`.includes(code));
    // No picture is left, and Maestro named one file after the code.
    assert.deepEqual(files, ["maestro.log", "report.xml", "step-006-inputText-[code].json"]);
  });
}

await test("taps that were given no code keep their pictures", async () => {
  let pictures: string[] = [];
  const look = (folder: string) => (pictures = globSync("*.png", { cwd: folder }));
  await printedBy(() =>
    tapsWith(showsCode(0), { code: "482913", values: { CODE: "Afton" }, look }),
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
      device: "none",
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
