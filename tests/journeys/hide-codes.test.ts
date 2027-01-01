import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, globSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { hideCodes } from "./hide-codes.ts";

const code = "482913";
const urlOf = (file: string) => JSON.stringify(new URL(file, import.meta.url).href);

/** A run that saves a phone's log while a code is in it, in a program of its own, so it can break. */
const run = (ending: string) => `
  import { existsSync, readFileSync, writeFileSync } from "node:fs";
  import { join } from "node:path";
  import { setTimeout as pause } from "node:timers/promises";
  import { hiddenProof } from ${urlOf("./hide-codes.ts")};
  import { saveOutput } from ${urlOf("./save-output.ts")};
  const { folder, save } = hiddenProof(process.env.PROOF);
  const log = join(folder, "device-simulator.log");
  writeFileSync(join(folder, "typed-${code}.txt"), "${code}");
  const says = 'console.log("Typed ${code}"); setTimeout(() => {}, 5000);';
  const stop = saveOutput(log, process.execPath, "-e", says);
  while (!readFileSync(log, "utf8").includes("${code}")) await pause(5);
  if (existsSync(process.env.PROOF)) throw new Error("The proof is there too early.");
  ${ending}`;

/** What is in the proof after the run, and in the folder it was written in. */
function filesAfter(ending: string) {
  const at = mkdtempSync(join(tmpdir(), "hidden-"));
  const proof = join(at, "proof");
  try {
    const { status, stderr } = spawnSync(
      process.execPath,
      ["--input-type=module", "--eval", run(ending)],
      { env: { ...process.env, PROOF: proof, TMPDIR: at }, encoding: "utf8", timeout: 30_000 },
    );
    const read = (folder: string) =>
      globSync("**/*.{log,txt}", { cwd: folder })
        .sort()
        .map((name) => `${name}: ${readFileSync(join(folder, name), "utf8").trim()}`);
    const [written] = globSync("proof-*", { cwd: at });
    return {
      status,
      stderr,
      hasProof: existsSync(proof),
      proof: existsSync(proof) ? read(proof) : [],
      written: written === undefined ? [] : read(join(at, written)),
    };
  } finally {
    rmSync(at, { recursive: true });
  }
}

await test("the proof is put in place with its codes hidden, also in names", () => {
  const { status, stderr, proof, written } = filesAfter(`await stop(); save(["${code}"]);`);
  assert.equal(status, 0, stderr);
  assert.deepEqual(proof, ["device-simulator.log: Typed [code]", "typed-[code].txt: [code]"]);
  assert.deepEqual(written, []);
});

for (const [what, ending] of [
  ["stops", "process.exit(1);"],
  ["is killed", `process.kill(process.pid, "SIGKILL"); await pause(5000);`],
  ["throws", `throw new Error("It broke");`],
] as const) {
  await test(`a run that ${what} while a code is in its logs leaves no proof`, () => {
    const { status, stderr, hasProof, written } = filesAfter(ending);
    assert.notEqual(status, 0);
    assert.doesNotMatch(stderr, /too early/);
    // The code was really there.
    assert.match(written.join(), /Typed 482913/);
    assert.ok(!hasProof);
  });
}

await test("a code is found with spaces in it too, and other numbers stay", () => {
  const hidden = hideCodes(`${code}, 4 8 2 9 1 3, 482 913, 4,8,2,9,1,3 and 482914`, [code]);
  assert.equal(hidden, "[code], [code], [code], 4,8,2,9,1,3 and 482914");
});
