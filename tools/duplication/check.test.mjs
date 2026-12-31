// Exercise the CI command against real Git objects and the locked scanner.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const block = (name) => Array.from({ length: 20 }, (_, i) => `const ${name}${i} = ${i};`).join("\n");
const old = block("old");
const other = block("other");

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), "copies-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  git("init", "-q");
  for (const dir of ["app", "metrics", "tools/duplication"]) mkdirSync(join(cwd, dir), { recursive: true });
  const write = (path, data) => writeFileSync(join(cwd, path), data);
  function commit(count, a = old, b = old) {
    write("app/a.ts", a);
    write("app/b.ts", b);
    write("metrics/speed-baseline.json", JSON.stringify({ duplication: count }));
    git("add", "app", "metrics", "tools");
    git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "fixture", "--allow-empty");
    return git("rev-parse", "HEAD");
  }
  const base = commit(1);
  function run(ref = base, script = join(import.meta.dirname, "check.mjs")) {
    const result = spawnSync(process.execPath, [script, ref], { cwd, encoding: "utf8" });
    assert.equal(result.signal, null);
    return { status: result.status, log: result.stdout + result.stderr };
  }
  return { cwd, commit, write, run };
}

test("hold, repeat and line shifts preserve the same copy", (t) => {
  const f = fixture(t);
  f.write("app/0.ts", other);
  f.commit(1, "\n" + old);
  for (let i = 0; i < 2; i++) assert.equal(f.run().status, 0);
});

test("raising the limit cannot hide another occurrence", (t) => {
  const f = fixture(t);
  f.write("app/c.ts", old);
  f.commit(2);
  assert.match(f.run().log, /New duplication/);
});

test("same count with a different copy fails", (t) => {
  const f = fixture(t);
  f.commit(1, other, other);
  const result = f.run();
  assert.equal(result.status, 1);
  assert.match(result.log, /New duplication/);
});

test("drop requires writing the new number in this commit", (t) => {
  const f = fixture(t);
  f.commit(1, old, other);
  assert.match(f.run().log, /set duplication to 0/);
  f.commit(0, old, other);
  assert.equal(f.run().status, 0);
});

test("missing, malformed, inflated and understated limits fail", (t) => {
  const f = fixture(t);
  for (const bad of [undefined, "1", -1, 2, 0, null]) {
    f.commit(bad);
    assert.match(f.run().log, /set duplication to 1/);
  }
});

test("unavailable base, stale trusted count and empty scan fail closed", (t) => {
  const f = fixture(t);
  assert.equal(f.run("").status, 1);
  assert.equal(f.run("a".repeat(40)).status, 1);
  const stale = f.commit(2);
  f.commit(1);
  assert.match(f.run(stale).log, /base/);
  f.commit(0, "", "");
  assert.match(f.run().log, /jscpd/);
});

test("bootstrap only from a tree predating the tool and still compare its groups", (t) => {
  const f = fixture(t);
  const initial = f.commit(undefined);
  f.write("tools/duplication/check.mjs", "// present");
  const missing = f.commit(undefined);
  f.commit(1);
  assert.equal(f.run(initial).status, 0);
  assert.match(f.run(missing).log, /Stale duplication limit/);
  f.commit(1, other, other);
  assert.match(f.run(initial).log, /New duplication/);
});

test("failed scanner, missing report and malformed report cannot pass", (t) => {
  const f = fixture(t);
  const script = join(f.cwd, "check.mjs");
  copyFileSync(join(import.meta.dirname, "check.mjs"), script);
  assert.match(f.run(undefined, script).log, /jscpd failed/);
  mkdirSync(join(f.cwd, "node_modules/jscpd"), { recursive: true });
  for (const [status, report] of [[1, "{}"], [0, null], [0, "invalid"], [0, "{}"]]) {
    f.write("node_modules/jscpd/run-jscpd.js", `
        const fs = require("node:fs");
        fs.mkdirSync("report");
        const data = ${JSON.stringify(report)};
        if (data) fs.writeFileSync("report/jscpd-report.json", data);
        process.exitCode = ${status};`);
    assert.equal(f.run(undefined, script).status, 1);
  }
});

test("a zero baseline holds and cannot be raised", (t) => {
  const f = fixture(t);
  const zero = f.commit(0, old, other);
  assert.equal(f.run(zero).status, 0);
  f.commit(1);
  assert.match(f.run(zero).log, /New duplication/);
});

test("inline suppression cannot hide an extra copy", (t) => {
  const f = fixture(t);
  f.write("app/c.ts", "// jscpd:ignore-start\n" + old + "\n// jscpd:ignore-end");
  f.commit(1);
  assert.equal(f.run().status, 1);
});

test("an edit in both old copies and a shorter surviving copy still hold", (t) => {
  const f = fixture(t);
  const edited = old.replace("old9 = 9", "old9 = 90");
  const shortened = old.split("\n").slice(3).join("\n");
  f.commit(1, edited, edited);
  assert.equal(f.run().status, 0);
  f.commit(1, shortened);
  assert.equal(f.run().status, 0);
});

test("a split needs the exact fragment count and cannot hide another copy", (t) => {
  const f = fixture(t);
  const long = old + "\n" + other;
  const base = f.commit(1, long, long);
  const edited = long.replace("old19 = 19", "old19 = 91");
  f.commit(1, edited, long);
  assert.match(f.run(base).log, /set duplication to 2/);
  const split = f.commit(2, edited, long);
  assert.equal(f.run(base).status, 0);
  assert.equal(f.run(split).status, 0);
  f.write("app/c.ts", other);
  f.commit(3, edited, long);
  assert.match(f.run(base).log, /New duplication/);
});

for (const [from, to] of [["ts", "tsx"], ["tsx", "ts"], ["js", "jsx"], ["jsx", "js"]]) {
  test(`a new ${from} to ${to} pair fails even when an old pair disappears`, (t) => {
    const f = fixture(t);
    f.write("app/source." + from, other);
    const base = f.commit(1);
    f.write("app/copy." + to, other);
    f.commit(1, old, "");
    const result = f.run(base);
    assert.equal(result.status, 1);
    assert.match(result.log, /New duplication.*copy\..*source\./);
  });
}

test("a different pair cannot reuse an old fingerprint", (t) => {
  const f = fixture(t);
  f.write("app/c.tsx", "// first\n" + old);
  f.write("app/d.ts", "// second\n" + old);
  f.commit(1, other, "");
  assert.match(f.run().log, /New duplication/);
});

test("a shifted copy can be edited, but an extension adds duplicated code", (t) => {
  const f = fixture(t);
  const edited = old.replace("old9 = 9", "old9 = 90");
  f.commit(1, "const first = true;\n" + edited, edited);
  assert.equal(f.run().status, 0);
  const longer = old + "\n" + other;
  f.commit(1, longer, longer);
  assert.match(f.run().log, /New duplication/);
});

test("moving a file preserves a pair, but reusing its bytes at new paths does not", (t) => {
  const f = fixture(t);
  f.write("app/c.tsx", old);
  f.write("app/d.ts", old);
  const base = f.commit(1, other, "");
  assert.match(f.run().log, /New duplication/);
  execFileSync("git", ["mv", "app/d.ts", "app/e.ts"], { cwd: f.cwd });
  f.commit(1, other, "");
  assert.equal(f.run(base).status, 0);
});
