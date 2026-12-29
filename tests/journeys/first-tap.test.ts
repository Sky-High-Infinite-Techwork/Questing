import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";

const folder = join(import.meta.dirname, "../../.maestro");

/** Taps that change nothing on the screen they are used on. */
const harmless = [
  "Step . of .",
  "Home", // The tab that is already open.
  "Find paid jobs and help requests near you.*",
];

/** The first thing a file taps after it brings the app to the front, and whether it did that. */
function start(path: string, isInFront = false): { isInFront: boolean; firstTap?: string } {
  const command =
    /^ *- (?:(launchApp)|tapOn:\s*(?:text:\s*)?(.+)|runFlow:\s*(?:file:\s*)?(\S+\.yaml))/gm;
  for (const [, launch, tap, file] of readFileSync(path, "utf8").matchAll(command)) {
    if (launch) isInFront = true;
    if (file) {
      const inner = start(join(dirname(path), file), isInFront);
      if (inner.firstTap !== undefined) return inner;
      isInFront = inner.isInFront;
    }
    if (tap && isInFront) return { isInFront, firstTap: tap.replace(/^(["'])(.*)\1$/, "$2") };
  }
  return { isInFront };
}

// The iPhone can cancel that tap, so a real one can be lost and look like a fault in the app.
for (const file of globSync("**/*.yaml", { cwd: folder })) {
  await test(`${file} starts with a tap that changes nothing, if it taps`, () => {
    const { firstTap } = start(join(folder, file));
    if (firstTap !== undefined) assert.ok(harmless.includes(firstTap), `It taps "${firstTap}"`);
  });
}
