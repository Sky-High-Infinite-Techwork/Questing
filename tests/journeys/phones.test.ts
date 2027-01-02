import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";

import { failedLine, phones, twoFingersOnAndroid } from "./phones.ts";

/** What asks for the list of phones that are ready. */
const question = { iphone: "simctl list devices booted", android: "devices" };

/**
 * The first line about a failed journey, with a stand-in program that prints this list of phones. Asked
 * anything else, or with no list to give, the stand-in fails.
 */
function lineWith(kind: keyof typeof phones, device: string, list?: string): string {
  const folder = mkdtempSync(join(tmpdir(), "phones-"));
  const path = process.env.PATH ?? "";
  try {
    const program = join(folder, kind === "iphone" ? "xcrun" : "adb");
    const isAsked = `process.argv.slice(2).join(" ") === ${JSON.stringify(question[kind])}`;
    const answer =
      list === undefined ? "process.exit(1)" : `process.stdout.write(${JSON.stringify(list)})`;
    writeFileSync(
      program,
      `#!${process.execPath}\nif (${isAsked}) ${answer};\nelse process.exit(1);`,
    );
    chmodSync(program, 0o755);
    process.env.PATH = `${folder}${delimiter}${path}`;
    const phone = phones[kind](device, "none");
    return failedLine(phone, kind, "smoke/1-opens.phone.ts", new Error("The tap failed."));
  } finally {
    process.env.PATH = path;
    rmSync(folder, { recursive: true });
  }
}

const notListed = (kind: string) =>
  `::error::The simulated ${kind} wasn't listed as ready when smoke/1-opens.phone.ts failed. That doesn't say why. See "Fix the cause, not the symptom" in START-HERE.md.`;

await test("a phone that is offline or gone is only called not ready, never stopped", () => {
  const android = (list: string) =>
    lineWith("android", "emulator-5554", `List of devices attached\n${list}\n`);
  assert.equal(android("emulator-5554\toffline"), notListed("android"));
  assert.equal(android(""), notListed("android"));
  assert.equal(lineWith("iphone", "ABC-1", "== Devices ==\n"), notListed("iphone"));
});

await test("a phone that is ready leaves the failure to the journey", () => {
  const failed = (kind: string) =>
    `::error::smoke/1-opens.phone.ts failed on ${kind}. The tap failed.`;
  assert.equal(lineWith("android", "emulator-5554", "emulator-5554\tdevice\n"), failed("android"));
  assert.equal(lineWith("iphone", "ABC-1", "iPhone (ABC-1) (Booted)\n"), failed("iphone"));
});

await test("a list of phones that can't be read never hides the journey's own error", () => {
  for (const kind of ["android", "iphone"] as const) {
    assert.equal(
      lineWith(kind, "emulator-5554"),
      `::error::smoke/1-opens.phone.ts failed on ${kind}. The tap failed.\nThe list of simulated phones couldn't be read either, so this can't say if the ${kind} was ready.`,
    );
  }
});

test("two fingers use the phone's own touch screen, and lift again", () => {
  const screen = (number: number, device: string) =>
    `add device ${String(number)}: ${device}\n  name:     "virtio_input_multi_touch_${String(number)}"\n    ABS_MT_POSITION_X     : value 0, min 0, max 32767, fuzz 0\n`;
  const devices = screen(2, "/dev/input/event3") + screen(1, "/dev/input/event2");
  const lines = twoFingersOnAndroid(devices).trim().split("\n");
  const touches = lines.filter((line) => line.startsWith("printf"));
  assert.ok(touches.every((line) => line.endsWith(" > /dev/input/event2")));
  const events = touches.flatMap((line) => {
    const bytes = Buffer.from(
      [...line.matchAll(/\\(\d{3})/g)].map(([, byte]) => parseInt(byte ?? "", 8)),
    );
    return Array.from({ length: bytes.length / 24 }, (_, i) => [
      bytes.readUInt16LE(i * 24 + 18),
      bytes.readInt32LE(i * 24 + 20),
    ]);
  });
  const withCode = (code: number) => events.filter(([its]) => its === code);
  const ids = withCode(0x39).map(([, id]) => id);
  const lifted = ids.filter((id) => id === -1).length;
  assert.ok(lifted > 0 && lifted === ids.length - lifted, "Each finger that touches must lift.");
  for (const [, place = -1] of [...withCode(0x35), ...withCode(0x36)])
    assert.ok(place >= 0 && place <= 32767, String(place));
  assert.throws(() => twoFingersOnAndroid("add device 1: /dev/input/event0\n"), /touch screen/);
});

test("writing by hand is off before two fingers touch, or a lesson covers the next box", () => {
  const folder = mkdtempSync(join(tmpdir(), "phones-"));
  const path = process.env.PATH ?? "";
  const asked = join(folder, "asked");
  const devices =
    'add device 1: /dev/input/event2\n  name:     "virtio_input_multi_touch_1"\n    ABS_MT_POSITION_X     : value 0, min 0, max 32767, fuzz 0\n';
  try {
    writeFileSync(
      join(folder, "adb"),
      `#!${process.execPath}\nconst words = process.argv.slice(4).join(" ");\nrequire("node:fs").appendFileSync(${JSON.stringify(asked)}, words + "\\n");\nif (words.includes("getevent")) process.stdout.write(${JSON.stringify(devices)});`,
    );
    chmodSync(join(folder, "adb"), 0o755);
    process.env.PATH = `${folder}${delimiter}${path}`;
    phones.android("emulator-5554", "none").twoFingers(folder);
    const lines = readFileSync(asked, "utf8").trim().split("\n");
    const off = lines.indexOf("shell settings put secure stylus_handwriting_enabled 0");
    const touch = lines.findIndex((line) => line.startsWith("shell su 0 sh"));
    assert.ok(off !== -1 && off < touch, lines.join("\n"));
  } finally {
    process.env.PATH = path;
    rmSync(folder, { recursive: true });
  }
});
