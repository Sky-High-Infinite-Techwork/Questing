// Exercise the CI command against real Git objects and the locked scanner.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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
  function save() {
    git("add", "app", "metrics", "tools");
    git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "fixture", "--allow-empty");
    return git("rev-parse", "HEAD");
  }
  function commit(count, a = old, b = old) {
    write("app/a.ts", a);
    write("app/b.ts", b);
    write("metrics/speed-baseline.json", JSON.stringify({ duplication: count }));
    return save();
  }
  const base = commit(1);
  function run(ref = base, script = join(import.meta.dirname, "check.mjs"), env = process.env) {
    const result = spawnSync(process.execPath, [script, ref], { cwd, env, encoding: "utf8" });
    assert.equal(result.signal, null);
    return { status: result.status, log: result.stdout + result.stderr };
  }
  return { cwd, base, commit, save, write, run };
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
  assert.match(f.run(stale).log, /Stale duplication limit on base/);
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
    // From the top, then from the bottom.
    for (const at of [i => i < changed, i => i >= 20 - changed]) {
      const edited = old.split("\n").map((line, i) => at(i) ? line.replace("old", "new") : line).join("\n");
      f.commit(1, edited, edited);
      const result = f.run();
      if (changed === 9) assert.equal(result.status, 0, result.log);
      else assert.match(result.log, /New duplication/);
    }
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

test("adding a single line to both copies is new duplication", (t) => {
  const f = fixture(t);
  const longer = old + "\nconst extra = 20;";
  f.commit(1, longer, longer);
  assert.match(f.run().log, /New duplication/);
});

test("a split cannot hide lines added to both copies", (t) => {
  const f = fixture(t);
  const long = old + "\n" + other;
  const base = f.commit(1, long, long);
  const extra = "\nconst added = 40;\nconst more = 41;";
  f.commit(2, long.replace("old19 = 19", "old19 = 91") + extra, long + extra);
  const result = f.run(base);
  assert.match(result.log, /base 1, head 2/);
  assert.match(result.log, /New duplication/);
});

test("an old pair edited in place still holds while a second copy of it in the same files fails", (t) => {
  const f = fixture(t);
  const edited = old.replace("old9 = 9", "old9 = 90");
  const a = "\nreturn 1;\n" + other + "\ntrue";
  const b = "\nthrow 2;\n" + block("apart") + "\nfalse";
  const base = f.commit(1, old + a, old + b);
  f.commit(2, edited + a + "\n" + old, edited + b + "\n" + old);
  const result = f.run(base);
  // It names the lines this commit wrote, not the old pair at the top.
  assert.equal(result.status, 1);
  assert.match(result.log, /New duplication "app\/a.ts":43 "app\/b.ts":43\b/);
  assert.doesNotMatch(result.log, /"app\/[ab].ts":1\b/);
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

// Commit these files with the count the check prints, as a builder would.
function holds(f, base, files, what) {
  for (const [path, code] of Object.entries(files)) f.write(path, code);
  const save = count => {
    f.write("metrics/speed-baseline.json", JSON.stringify({ duplication: count }));
    return f.save();
  };
  let head = save(0);
  let result = f.run(base);
  const count = result.log.match(/set duplication to (\d+)/);
  if (count) {
    head = save(Number(count[1]));
    result = f.run(base);
  }
  assert.equal(result.status, 0, what + "\n" + result.log);
  return head;
}

const rows = Array.from({ length: 26 }, (_, i) => `const row${i} = ${i};`);
const text = (...copies) => copies.map((copy, i) => `start(${i});\n${copy.join("\n")}\nstop(${i});\n`).join("");

// Every line is walked in one commit: group n has its own code, and its edit is at line n.
for (const copies of [2, 3]) {
  for (const [edit, change] of Object.entries({
    "line added": (code, n) => code.toSpliced(n, 0, "fresh(1);"),
    "line changed": (code, n) => code.with(n, "const fresh = 1;"),
    "line removed": (code, n) => code.toSpliced(n, 1),
  })) {
    test(`one ${edit}, at every line of one of ${copies} copies, passes`, (t) => {
      const f = fixture(t);
      const first = {};
      for (let n = 0; n < rows.length; n++) {
        const code = rows.map(row => row.replace("row", `group${n}row`));
        for (let i = 0; i < copies; i++) f.write(`app/group${n}copy${i}.ts`, text(code));
        first[`app/group${n}copy0.ts`] = text(change(code, n));
      }
      const base = f.commit(rows.length * (copies - 1), "one();", "two();");
      holds(f, base, first, edit);
    });
  }
}

// The same walk, but the commit also writes a whole extra copy. Git then traces half of each
// copy, or all of the new one, so neither looks new by its history alone.
for (const size of [13, 20]) {
  for (const copies of [2, 3]) {
    for (const [edit, change] of Object.entries({
      "line added": (code, n) => code.toSpliced(n, 0, "fresh(1);"),
      "line changed": (code, n) => code.with(n, "const fresh = 1;"),
      "line removed": (code, n) => code.toSpliced(n, 1),
    })) {
      test(`one ${edit} at any of ${size} lines, in one of ${copies} copies, cannot hide an extra copy`, (t) => {
        const f = fixture(t);
        const heads = {};
        const places = { after: (a, b) => [a, b], before: (a, b) => [b, a] };
        for (let n = 0; n < size; n++) {
          for (const [place, join] of Object.entries(places)) {
            const name = `${place}${n}`;
            const code = Array.from({ length: size }, (_, i) => `const ${name}row${i} = ${i};`);
            for (let i = 0; i < copies; i++) f.write(`app/${name}copy${i}.ts`, code.join("\n"));
            heads[name] = join(change(code, n), code).flat().join("\n");
          }
        }
        const base = f.commit(size * 2 * (copies - 1) + 1);
        for (const [name, head] of Object.entries(heads)) f.write(`app/${name}copy0.ts`, head);
        f.commit(1);
        const { status, log } = f.run(base);
        assert.equal(status, 1);
        for (const name of Object.keys(heads)) {
          assert.match(log, new RegExp(`New duplication.*"app/${name}copy0\\.ts"`), name);
        }
      });
    }
  }
}

test("a second copy needs more than half the lines, close together, that were not there before", (t) => {
  const code = rows.slice(0, 20);
  const apart = gap => code.flatMap((row, i) => [row, ...Array.from({ length: gap }, (_, j) => `gap${i}x${j}();`)]);
  // The old copy is 22 lines: these 20, with one above and one below.
  // Twelve of them already stand in a lookalike, each with a line of its own beside it.
  const alike = code.slice(1, 13).flatMap((row, i) => [row, `own${i}();`]);
  for (const [what, before, after, blocked] of [
    ["half the lines", [], code.slice(0, 11), false],
    ["one more than half", [], code.slice(0, 12), true],
    ["every line, far apart", [], apart(4), false],
    ["every line, close together", [], apart(1), true],
    ["one more line in an old lookalike", alike, [code[0], ...alike], false],
  ]) {
    const f = fixture(t);
    f.write("app/one.ts", text(code, before));
    f.write("app/two.ts", text(code));
    const base = f.commit(2);
    f.write("app/one.ts", text(code, after));
    f.commit(2);
    const { status, log } = f.run(base);
    assert.equal(status, blocked ? 1 : 0, what + "\n" + log);
    if (blocked) assert.match(log, /New duplication.*one\.ts/, what);
  }
});

test("a blocked change says what to do without a stack trace", (t) => {
  const f = fixture(t);
  f.write("app/c.ts", old);
  f.commit(2);
  assert.match(f.run().log, /New duplication must be removed\n$/);
  rmSync(join(f.cwd, "app/c.ts"));
  f.commit(0);
  assert.match(f.run().log, /\nIn metrics\/speed-baseline\.json set duplication to 1\n$/);
  const wrong = f.commit(7);
  assert.match(f.run(wrong).log, /\nStale duplication limit on base\n$/);
});

const inOneFile = (name, first, code) => ({ [`app/${name}a.ts`]: text(first, code, code) });
const inTwoFiles = (name, first, code) =>
  ({ [`app/${name}a.ts`]: text(first, code), [`app/${name}b.ts`]: text(code) });
for (const [layout, build] of [["one file", inOneFile], ["two files", inTwoFiles]]) {
  test(`three copies in ${layout}: an edit to one passes, also with a move, and a new copy fails`, (t) => {
    const f = fixture(t);
    const edits = Object.entries({
      start: code => code.with(0, "const fresh = 1;"),
      middle: code => code.with(12, "const fresh = 1;"),
      longer: code => code.toSpliced(13, 0, "fresh(1);"),
      shorterstart: code => code.slice(3),
      shorterend: code => code.slice(0, -3),
      removed: () => [],
    });
    const own = name => rows.map(row => row.replace("row", name));
    const all = change => Object.assign({}, ...edits.map(([name, edit]) =>
      build(name, change ? edit(own(name)) : own(name), own(name))));
    for (const [path, code] of Object.entries(all(false))) f.write(path, code);
    const base = f.commit(edits.length * 2, "one();", "two();");

    const extra = build("start", own("start"), own("start"));
    f.write("app/starta.ts", extra["app/starta.ts"] + text(own("start")));
    f.commit(edits.length * 2 + 1, "one();", "two();");
    assert.match(f.run(base).log, /New duplication.*starta/);
    f.write("app/starta.ts", extra["app/starta.ts"]);
    f.write("app/new.ts", text(own("start")));
    f.commit(edits.length * 2 + 1, "one();", "two();");
    assert.match(f.run(base).log, /New duplication.*new/);
    rmSync(join(f.cwd, "app/new.ts"));

    const head = holds(f, base, all(true), "edited");
    assert.equal(f.run(head).status, 0, "next run");
    const moved = {};
    for (const [path, code] of Object.entries(all(true))) {
      if (path.endsWith("a.ts")) rmSync(join(f.cwd, path));
      moved[path.replace(/a\.ts$/, "z.ts")] = code;
    }
    holds(f, base, moved, "edited and moved");
  });
}

test("a block moved inside its file stays old, and a second one there is new", (t) => {
  const f = fixture(t);
  const rest = block("rest") + "\n" + block("more") + "\n";
  const base = f.commit(1, old + "\n" + rest);
  f.commit(1, rest + old);
  const moved = f.run(base);
  assert.equal(moved.status, 0, moved.log);
  f.commit(2, old + "\n" + rest + old);
  assert.match(f.run(base).log, /New duplication/);
  // Moving one copy pays for one copy, not for two.
  f.commit(2, rest + old + "\nagain();\n" + old);
  assert.match(f.run(base).log, /New duplication/);
});

test("the second copy in a file can move while the first stays and is edited", (t) => {
  const f = fixture(t);
  const rest = block("rest") + "\n" + block("more") + "\n";
  const base = f.commit(2, text(rows, rows) + rest, text(rows));
  const first = rows.with(13, "const fresh = 1;");
  holds(f, base, { "app/a.ts": text(first) + rest + "again();\n" + text([], rows).slice(text([]).length) }, "moved");
});

test("a file that Git calls binary is still compared line by line", (t) => {
  const f = fixture(t);
  const base = f.commit(1, old, "// \0\n" + old);
  f.commit(1, old, "// \0\n" + other + "\n" + old);
  const result = f.run(base);
  assert.equal(result.status, 0, result.log);
});

test("new lines shared by both copies fail in the middle and at both edges", (t) => {
  const f = fixture(t);
  const base = f.commit(1, text(rows), text(rows));
  for (const n of [0, 13, rows.length]) {
    const grown = text(rows.toSpliced(n, 0, "fresh(1);"));
    f.commit(1, grown, grown);
    assert.match(f.run(base).log, /New duplication/, "line " + n);
  }
});

test("a shared line written next to a copy is new, even when the same line stands nearby", (t) => {
  const f = fixture(t);
  const near = own => text(["near();", own, ...rows, own, "near();"]);
  // The line between belongs to one side only, so the match starts or ends beside it.
  const grown = (own, top, end) =>
    text(["near();", own, "new " + own, ...top, ...rows, ...end, "new " + own, own, "near();"]);
  const base = f.commit(1, near("one();"), near("two();"));
  for (const [top, end] of [[["near();"], []], [[], ["near();"]]]) {
    f.commit(1, grown("one();", top, end), grown("two();", top, end));
    assert.match(f.run(base).log, /New duplication/);
  }
});

test("a line added beside one copy can equal the old line there", (t) => {
  const f = fixture(t);
  // The lines around the two copies differ, so only the copy itself is shared.
  const files = (a, b) => [text(a), text(b).replace("start(0)", "begin(9)").replace("stop(0)", "close(9)")];
  const near = ["near();", ...rows, "near();"];
  const base = f.commit(1, ...files(near, near));
  const top = ["near();", "fresh(1);", ...near];
  // Git reads the first near() here as the new line: the added block ends in a blank line.
  const end = [...near, "fresh(2);", "", "near();"];
  const both = ["near();", "fresh(1);", ...end];
  for (const sides of [[both, near], [near, both], [top, end], [end, top]]) {
    f.commit(1, ...files(...sides));
    const result = f.run(base);
    assert.equal(result.status, 0, result.log);
  }
});

test("the same comment added to both copies passes", (t) => {
  const f = fixture(t);
  const base = f.commit(1, text(rows), text(rows));
  const noted = text(rows.toSpliced(13, 0, "// Why this is here.", "/* And", " * more. */"));
  f.commit(1, noted, noted);
  const result = f.run(base);
  assert.equal(result.status, 0, result.log);
});

test("only regular UTF-8 files can be scanned", (t) => {
  const f = fixture(t);
  symlinkSync("a.ts", join(f.cwd, "app/c.ts"));
  f.commit(1);
  assert.match(f.run().log, /Expected a regular source file/);
  rmSync(join(f.cwd, "app/c.ts"));
  f.write("app/c.ts", Buffer.from([0x22, 0xff, 0x22]));
  f.commit(1);
  const result = f.run();
  assert.equal(result.status, 1);
  assert.match(result.log, /ERR_ENCODING_INVALID_ENCODED_DATA/);
});

test("a copy counts from 10 lines and 60 tokens, comments left out", (t) => {
  const f = fixture(t);
  const wide = Array.from({ length: 10 }, (_, i) => `const wide${i} = [${i}, ${i}, ${i}];`);
  const exact = Array.from({ length: 12 }, (_, i) => `const exact${i} = ${i};`);
  const pairs = {
    "10 lines": [wide, true],
    "9 lines": [wide.slice(1), false],
    "60 tokens": [exact, true],
    "59 tokens": [exact.with(5, "exact5 = 5;"), false],
  };
  for (const [what, [code, blocked]] of Object.entries(pairs)) {
    f.write("app/c.ts", code.join("\n"));
    f.write("app/d.ts", code.join("\n"));
    f.commit(1);
    const result = f.run();
    assert.equal(result.status, blocked ? 1 : 0, what + "\n" + result.log);
    if (blocked) assert.match(result.log, /New duplication.*c\.ts.*d\.ts/, what);
  }
  f.write("app/c.ts", exact.join("\n"));
  f.write("app/d.ts", exact.map((line, i) => `// note ${i}\n${line}`).join("\n"));
  f.commit(1);
  assert.match(f.run().log, /New duplication.*c\.ts.*d\.ts/);
});

test("a new copy inside a very long or very large file is found", (t) => {
  const f = fixture(t);
  for (const padding of ["//\n".repeat(60000), "// " + "x".repeat(3 * 1024 * 1024) + "\n"]) {
    f.write("app/c.ts", padding + old);
    f.commit(1);
    assert.match(f.run().log, /New duplication.*"app\/c\.ts"/);
  }
});

test("an ignore file around the scan folder cannot hide a copy", (t) => {
  const f = fixture(t);
  f.write("app/c.ts", old);
  f.commit(1);
  f.write(".gitignore", "00000002.ts\n");
  const result = f.run(undefined, undefined, { ...process.env, TMPDIR: f.cwd });
  assert.match(result.log, /New duplication.*"app\/c\.ts"/);
});

test("the base must be a full commit SHA, never a name that can move", (t) => {
  const f = fixture(t);
  f.commit(1);
  for (const ref of ["HEAD", "HEAD^", f.base.slice(0, 12)]) {
    assert.match(f.run(ref).log, /Expected a full base commit SHA/);
  }
});

test("a scanner report with any one field spoiled cannot pass", (t) => {
  const f = fixture(t);
  const script = join(f.cwd, "check.mjs");
  copyFileSync(join(import.meta.dirname, "check.mjs"), script);
  mkdirSync(join(f.cwd, "node_modules/jscpd"), { recursive: true });
  const side = (name, start, end) => ({ name, start, end });
  const report = (change) => {
    const good = {
      duplicates: [{ firstFile: side("00000000.ts", 1, 20), secondFile: side("00000001.ts", 1, 20) }],
      statistics: { total: { clones: 1, sources: 2 } },
    };
    change(good);
    f.write("node_modules/jscpd/run-jscpd.js", `
        const fs = require("node:fs");
        fs.mkdirSync("report");
        fs.writeFileSync("report/jscpd-report.json", ${JSON.stringify(JSON.stringify(good))});`);
    return f.run(undefined, script);
  };
  assert.equal(report(() => {}).status, 0);
  for (const change of [
    d => { d.duplicates = {}; d.statistics.total.clones = undefined; },
    d => { d.statistics.total.clones = 2; },
    d => { d.statistics.total.sources = 0; },
    d => { d.statistics.total.sources = "2"; },
    d => { d.duplicates[0].firstFile.name = "other.ts"; },
    d => { d.duplicates[0].secondFile.start = 0; },
    d => { d.duplicates[0].secondFile.start = "1"; },
    d => { d.duplicates[0].firstFile.end = 20.5; },
    d => { d.duplicates[0].firstFile.end = 0; },
  ]) {
    const result = report(change);
    assert.equal(result.status, 1, change.toString());
    assert.match(result.log, /Invalid jscpd report/, change.toString());
  }
});
