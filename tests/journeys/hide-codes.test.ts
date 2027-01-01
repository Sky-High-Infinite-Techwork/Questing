import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";

import { hideCodesIn } from "./hide-codes.ts";

const code = "482913";
const urlOf = (file: string) => JSON.stringify(new URL(file, import.meta.url).href);

function tapFolders(t: TestContext) {
  const folder = mkdtempSync(join(tmpdir(), "taps-"));
  t.after(() => {
    rmSync(folder, { recursive: true });
  });
  const step = join(folder, "step");
  mkdirSync(step);
  return { folder, step };
}

await test("hiding in place renames a nested log and masks its text before diagnostics", (t) => {
  const { folder, step } = tapFolders(t);
  // Keep even non-UTF-8 bytes around the typed code.
  writeFileSync(join(step, `typed-${code}.log`), `\xffTyped ${code}\n`, "latin1");

  hideCodesIn(folder, [code]);

  assert.deepEqual(readdirSync(step), ["typed-[code].log"]);
  assert.equal(readFileSync(join(step, "typed-[code].log"), "latin1"), "\xffTyped [code]\n");
});

await test("hiding in place rejects a link without changing its target", (t) => {
  const { folder, step } = tapFolders(t);
  const outside = join(folder, "outside.log");
  writeFileSync(outside, code);
  symlinkSync(outside, join(step, "link.log"));

  assert.throws(() => {
    hideCodesIn(step, [code]);
  }, /Unexpected entry in phone proof/);
  assert.equal(readFileSync(outside, "utf8"), code);
});

/** A run that saves a phone's log while a code is in it, in a program of its own, so it can break. */
const run = (ending: string) => `
  import fs, { existsSync, readFileSync, writeFileSync } from "node:fs";
  import { syncBuiltinESMExports } from "node:module";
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
      readdirSync(folder, { recursive: true, encoding: "utf8" })
        .filter((name) => /\.(log|txt)$/.test(name))
        .sort()
        .map((name) => `${name}: ${readFileSync(join(folder, name), "utf8").trim()}`);
    const folders = readdirSync(at);
    assert.deepEqual(
      folders.filter((name) => name.startsWith("proof-clean-")),
      [],
    );
    const written = folders.find((name) => name.startsWith("proof-"));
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

for (const depth of ["top", "nested"]) {
  await test(`a read failure in the ${depth} proof folder stops save before any copy`, () => {
    const { status, stderr, hasProof } = filesAfter(`
      await stop();
      const nested = join(folder, "nested");
      fs.mkdirSync(nested);
      writeFileSync(join(nested, "typed.log"), "${code}");
      const unreadable = ${depth === "top" ? "folder" : "nested"};
      const read = fs.readdirSync;
      fs.readdirSync = (path, ...args) => {
        if (path === unreadable) throw Error("Cannot list ${depth}");
        return read(path, ...args);
      };
      fs.cpSync = () => { throw Error("Copy started"); };
      syncBuiltinESMExports();
      save(["${code}"]);`);
    assert.equal(status, 1);
    assert.match(stderr, new RegExp("Error: Cannot list " + depth));
    assert.ok(!hasProof);
  });
}

await test("a late addition or rewrite cannot put uninspected bytes in the proof", () => {
  const { status, stderr, proof } = filesAfter(`
    await stop();
    const copy = fs.cpSync;
    fs.cpSync = (...args) => {
      writeFileSync(log, "changed ${code}");
      writeFileSync(join(folder, "late.log"), "late ${code}");
      return copy(...args);
    };
    syncBuiltinESMExports();
    save(["${code}"]);`);
  assert.equal(status, 0, stderr);
  assert.deepEqual(proof, ["device-simulator.log: Typed [code]", "typed-[code].txt: [code]"]);
});

await test("the snapshot preserves nested pictures and hides directory names and text", () => {
  const { status, stderr, proof } = filesAfter(`
    await stop();
    const nested = join(folder, "step-${code}");
    fs.mkdirSync(nested);
    writeFileSync(join(nested, "typed.log"), "Typed ${code}");
    // A sequence of bytes matching a code must not be rewritten inside a picture.
    const bytes = Buffer.concat([Buffer.from([0, 255, 128, 1]), Buffer.from("${code}")]);
    writeFileSync(join(nested, "screen.png"), bytes);
    save(["${code}"]);
    const saved = readFileSync(join(process.env.PROOF, "step-[code]", "screen.png"));
    if (!bytes.equals(saved)) throw Error("Picture changed");`);
  assert.equal(status, 0, stderr);
  assert.deepEqual(proof, [
    "device-simulator.log: Typed [code]",
    "step-[code]/typed.log: Typed [code]",
    "typed-[code].txt: [code]",
  ]);
});

await test("an entry that is neither a file nor a directory stops publication", () => {
  const { status, stderr, hasProof } = filesAfter(`
    await stop();
    fs.symlinkSync(log, join(folder, "link"));
    save(["${code}"]);`);
  assert.equal(status, 1);
  assert.match(stderr, /Unexpected entry in phone proof/);
  assert.ok(!hasProof);
});
