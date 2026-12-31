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

test("a move with an import edit keeps the old pair, a replacement at the same count fails", (t) => {
  const f = fixture(t);
  f.write("app/card.tsx", 'import theme from "./theme";\n' + old);
  const base = f.commit(1, old, other);
  mkdirSync(join(f.cwd, "app/ui"));
  execFileSync("git", ["mv", "app/card.tsx", "app/ui/card.tsx"], { cwd: f.cwd });
  f.write("app/ui/card.tsx", 'import theme from "../theme";\n' + old);
  f.commit(1, old, other);
  const move = f.run(base);
  assert.equal(move.status, 0, move.log);
  assert.match(move.log, /base 1, head 1/);
  f.write("app/ui/card.tsx", 'import theme from "../theme";\n' + other);
  f.commit(1, old, other);
  const replacement = f.run(base);
  assert.equal(replacement.status, 1);
  assert.match(replacement.log, /base 1, head 1/);
  assert.match(replacement.log, /New duplication/);
});

test("both copies must retain strictly more than half their lines", (t) => {
  const f = fixture(t);
  for (const changed of [9, 10, 19]) {
    const edited = old.split("\n").map((line, i) => i < changed ? line.replace("old", "new") : line).join("\n");
    f.commit(1, edited, edited);
    const result = f.run();
    if (changed === 9) assert.equal(result.status, 0, result.log);
    else assert.match(result.log, /New duplication/);
  }
});

test("surviving lines on one side cannot cover a new copy on the other", (t) => {
  const f = fixture(t);
  const edited = old.replace("old9 = 9", "old9 = 90");
  const base = f.commit(1, old, old + "\n" + other);
  const broken = old.replace("old9 = 9", "old9 = 99");
  f.commit(1, edited, broken + "\n" + other + "\n" + edited);
  const result = f.run(base);
  assert.match(result.log, /base 1, head 1/);
  assert.match(result.log, /New duplication/);
});

test("a shifted and reindented old range survives a shared edit", (t) => {
  const f = fixture(t);
  const edited = old.replace("old9 = 9", "old9 = 90");
  f.commit(1, "// heading\n".repeat(30) + edited.replace(/^/gm, "    "), edited);
  const result = f.run();
  assert.equal(result.status, 0, result.log);
});

test("adding a single shared line exceeds the old token limit", (t) => {
  const f = fixture(t);
  const longer = old + "\nconst extra = 20;";
  f.commit(1, longer, longer);
  assert.match(f.run().log, /New duplication/);
});

test("fragments together must fit the old token limit", (t) => {
  const f = fixture(t);
  const long = old + "\n" + other;
  const base = f.commit(1, long, long);
  const extra = "\nconst added = 40;\nconst more = 41;";
  f.commit(2, long.replace("old19 = 19", "old19 = 91") + extra, long + extra);
  const result = f.run(base);
  assert.match(result.log, /base 1, head 2/);
  assert.match(result.log, /New duplication/);
});

test("reserve the original match even when an edited copy comes first", (t) => {
  const f = fixture(t);
  const edited = old.replace("old9 = 9", "old9 = 90");
  const a = "\nreturn 1;\n" + other + "\ntrue";
  const b = "\nthrow 2;\n" + block("apart") + "\nfalse";
  const base = f.commit(1, old + a, old + b);
  f.commit(2, edited + a + "\n" + old, edited + b + "\n" + old);
  const result = f.run(base);
  assert.match(result.log, /New duplication "app\/a.ts":1 "app\/b.ts":1\b/);
});

test("a renamed file cannot borrow another pair's fingerprint after a drop", (t) => {
  const f = fixture(t);
  const padding = block("padding") + "\n" + block("more") + "\n";
  f.write("app/card.ts", padding + old);
  f.write("app/c.ts", other);
  f.write("app/d.ts", other);
  const base = f.commit(2, old, block("unique"));
  execFileSync("git", ["mv", "app/card.ts", "app/moved.ts"], { cwd: f.cwd });
  f.write("app/moved.ts", padding + other);
  f.write("app/c.ts", "");
  f.write("app/d.ts", "");
  f.commit(1, other, block("unique"));
  const result = f.run(base);
  assert.match(result.log, /base 2, head 1/);
  assert.match(result.log, /New duplication/);
});

function threeCopies(t) {
  const f = fixture(t);
  f.write("app/c.ts", old);
  const base = f.commit(2);
  return { ...f, base };
}

test("removing the first of three copies leaves the other two at the lower count", (t) => {
  const f = threeCopies(t);
  f.commit(2, other);
  assert.match(f.run(f.base).log, /set duplication to 1/);
  f.commit(1, other);
  const result = f.run(f.base);
  assert.equal(result.status, 0, result.log);
  assert.match(result.log, /base 2, head 1/);
});

test("editing one of three copies can expose a pair the scanner omitted", (t) => {
  const f = threeCopies(t);
  f.commit(2, old.replace("old1 = 1", "old1 = 99"));
  const result = f.run(f.base);
  assert.equal(result.status, 0, result.log);
  assert.match(result.log, /base 2, head 2/);
});

for (const header of ["", "// moved\n"]) {
  test(`moving the last of three copies ahead of the others ${header ? "with edits" : "unchanged"}`, (t) => {
    const f = threeCopies(t);
    execFileSync("git", ["mv", "app/c.ts", "app/0c.ts"], { cwd: f.cwd });
    f.write("app/0c.ts", header + old);
    f.commit(2);
    const result = f.run(f.base);
    assert.equal(result.status, 0, result.log);
    assert.match(result.log, /base 2, head 2/);
  });
}

test("a fourth occurrence cannot join a group of three", (t) => {
  const f = threeCopies(t);
  f.write("app/d.ts", old);
  f.commit(3);
  const result = f.run(f.base);
  assert.equal(result.status, 1, result.log);
  assert.match(result.log, /New duplication/);
});

test("a drop in a group of three cannot pay for a new pair elsewhere", (t) => {
  const f = threeCopies(t);
  f.write("app/d.ts", other);
  f.write("app/e.ts", other);
  f.commit(2, "");
  const result = f.run(f.base);
  assert.match(result.log, /base 2, head 2/);
  assert.equal(result.status, 1, result.log);
  assert.match(result.log, /New duplication.*d\.ts.*e\.ts/);
});

test("two surviving members cannot replace their old block with different code", (t) => {
  const f = threeCopies(t);
  f.write("app/c.ts", other);
  f.commit(1, "", other);
  const result = f.run(f.base);
  assert.match(result.log, /base 2, head 1/);
  assert.equal(result.status, 1, result.log);
  assert.match(result.log, /New duplication.*b\.ts.*c\.ts/);
});

test("an omitted pair cannot reuse another group's fingerprint after a drop", (t) => {
  const f = fixture(t);
  f.write("app/c.ts", old);
  f.write("app/d.ts", other);
  f.write("app/e.ts", other);
  const base = f.commit(3);
  f.write("app/c.ts", other);
  f.write("app/d.ts", "");
  f.write("app/e.ts", "");
  f.commit(1, "", other);
  const result = f.run(base);
  assert.match(result.log, /base 3, head 1/);
  assert.equal(result.status, 1, result.log);
  assert.match(result.log, /New duplication.*b\.ts.*c\.ts/);
});

test("an omitted pair cannot grow even when the third copy disappears", (t) => {
  const f = threeCopies(t);
  const longer = old + "\nconst extra = 20;";
  f.write("app/c.ts", longer);
  f.commit(1, "", longer);
  const result = f.run(f.base);
  assert.match(result.log, /base 2, head 1/);
  assert.equal(result.status, 1, result.log);
  assert.match(result.log, /New duplication.*b\.ts.*c\.ts/);
});

test("overlapping copies of different lengths can change partners after a split", (t) => {
  const f = fixture(t);
  const long = block("before") + "\n" + old + "\n" + other;
  f.write("app/c.ts", long);
  const base = f.commit(2, old, long);
  f.commit(4, old, long.replace("old14 = 14", "old14 = 91"));
  const result = f.run(base);
  assert.equal(result.status, 0, result.log);
  assert.match(result.log, /base 2, head 4/);
});

test("two ranges in the same file can outlive the third copy", (t) => {
  const f = fixture(t);
  const both = old + "\nreturn 1;\n" + other + "\nthrow 2;\n" + old;
  const base = f.commit(2, old, both);
  f.commit(1, "", both);
  const result = f.run(base);
  assert.equal(result.status, 0, result.log);
  assert.match(result.log, /base 2, head 1/);
});

test("four copies can lose their first partner and still hold on the next run", (t) => {
  const f = fixture(t);
  f.write("app/c.ts", old);
  f.write("app/d.ts", old);
  const base = f.commit(3);
  const reduced = f.commit(2, other);
  const result = f.run(base);
  assert.equal(result.status, 0, result.log);
  assert.match(result.log, /base 3, head 2/);
  assert.equal(f.run(reduced).status, 0);
});

test("a non-ancestor with identical code cannot replace the trusted base", (t) => {
  const f = fixture(t);
  const later = f.commit(1);
  execFileSync("git", ["switch", "-q", "--detach", "HEAD^"], { cwd: f.cwd });
  assert.equal(f.run(later).status, 1);
});

test("test and spec files are excluded even when they contain exact copies", (t) => {
  const f = fixture(t);
  f.write("app/example.test.tsx", old);
  f.write("app/example.spec.ts", old);
  f.commit(1);
  const result = f.run();
  assert.equal(result.status, 0, result.log);
});

test("a replacement file with a small shared portion is not a rename", (t) => {
  const f = fixture(t);
  f.write("app/card.ts", block("before") + "\n" + block("previous") + "\n" + old);
  const base = f.commit(1, old, other);
  execFileSync("git", ["mv", "app/card.ts", "app/new.ts"], { cwd: f.cwd });
  f.write("app/new.ts", block("after") + "\n" + block("replacement") + "\n" + old);
  f.commit(1, old, other);
  const result = f.run(base);
  assert.equal(result.status, 1, result.log);
  assert.match(result.log, /New duplication.*a\.ts.*new\.ts/);
});
