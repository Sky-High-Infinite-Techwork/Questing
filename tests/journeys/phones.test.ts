import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";

import { failedLine, phones } from "./phones.ts";

/** The first line about a failed journey, with a stand-in program that prints this list of phones. */
function lineWith(kind: keyof typeof phones, device: string, list: string): string {
  const folder = mkdtempSync(join(tmpdir(), "phones-"));
  const path = process.env.PATH ?? "";
  try {
    const program = join(folder, kind === "iphone" ? "xcrun" : "adb");
    writeFileSync(program, `#!${process.execPath}\nprocess.stdout.write(${JSON.stringify(list)});`);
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
  `::error::The simulated ${kind} wasn't listed as available when smoke/1-opens.phone.ts failed. That doesn't say why. See "Fix the cause, not the symptom" in START-HERE.md.`;

await test("a phone that is offline or gone is only called not available, never stopped", () => {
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
