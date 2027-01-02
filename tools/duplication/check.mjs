// Compare committed product code with the trusted CI base, never a PR-supplied clone list.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";

const baseline = "metrics/speed-baseline.json";
const run = (input, ...args) => execFileSync("git", args, { input, maxBuffer: 32 * 1024 * 1024 });
const git = (...args) => run("", ...args);
const read = (path) => JSON.parse(readFileSync(path, "utf8"));

function sources(ref, cwd) {
  // Materialize only blobs. No checkout filters, symlinks, local config or ignore files.
  const found = [];
  const tree = git("ls-tree", "-rz", ref, "--", "app", "server", "shared").toString();
  for (const entry of tree.split("\0")) {
    const tab = entry.indexOf("\t");
    const path = entry.slice(tab + 1);
    if (!/\.[cm]?[jt]sx?$/.test(path) || /\.(test|spec)\.[^.]+$/.test(path)) continue;
    const [mode, , id] = entry.slice(0, tab).split(" ");
    if (!mode.startsWith("100")) throw Error("Expected a regular source file");
    found.push({ path, id });
  }
  // One Git process reads every file: "<id> blob <bytes>", the file, a newline.
  const blobs = run(found.map(file => file.id + "\n").join(""), "cat-file", "--batch");
  const files = new Map();
  let at = 0;
  for (const { path, id } of found) {
    const start = blobs.indexOf("\n", at) + 1;
    const end = start + Number(blobs.toString("utf8", at, start).split(" ")[2]);
    at = end + 1;
    const code = new TextDecoder("utf-8", { fatal: true }).decode(blobs.subarray(start, end));
    if (/jscpd:ignore/i.test(code)) throw Error("Inline jscpd suppression in " + JSON.stringify(path));
    const name = String(files.size).padStart(8, "0") + extname(path);
    files.set(name, { path, id, lines: lines(code) });
    writeFileSync(join(cwd, name), code);
  }
  return files;
}

function scan(ref, dir, name) {
  const cwd = join(dir, name);
  mkdirSync(cwd);
  const files = sources(ref, cwd);
  // Invoke only the separately locked CLI. Never search PATH or the root workspace.
  const result = spawnSync(process.execPath, [
    join(import.meta.dirname, "node_modules/jscpd/run-jscpd.js"),
    "--min-lines", "10", "--min-tokens", "60", "--mode", "weak",
    // Keep TS annotations in the token stream, including for TS ↔ TSX matches.
    "--cross-formats", "typescript,tsx;javascript,jsx",
    // Cover every blob within the Git read limit instead of silently skipping large files.
    "--max-size", "33554432",
    "--no-gitignore", "--reporters", "json", "--output", "report", ".",
  ], { cwd, timeout: 60000 });
  if (result.status !== 0) throw Error("jscpd failed or scanned no source files");
  const { duplicates, statistics: { total } } = read(join(cwd, "report/jscpd-report.json"));
  if (!Array.isArray(duplicates) || duplicates.length !== total.clones ||
      !Number.isInteger(total.sources) || total.sources <= 0 ||
      duplicates.some(d => [d.firstFile, d.secondFile].some(f => !files.has(f.name) ||
        !Number.isSafeInteger(f.start) || !Number.isSafeInteger(f.end) ||
        f.start < 1 || f.end < f.start))) {
    throw Error("Invalid jscpd report");
  }
  const matches = duplicates.map(({ firstFile, secondFile }) =>
    [firstFile, secondFile].map(f => ({ ...files.get(f.name), start: f.start, end: f.end })));
  return { files, matches };
}

// Where each line of a file came from: origin[n] is the base line that became
// line n, or 0 for a line this commit wrote. No base line is ever used twice, so
// a second copy of old code can never pass as old.
function trace(old, current) {
  const diff = git("diff", "--no-ext-diff", "--no-textconv", "--text", "-w", "-U0",
    "--diff-algorithm=minimal", old.id, current.id).toString();
  const before = old.lines, after = current.lines;
  const origin = Array(after.length).fill(0);
  let from = 1, to = 1;
  const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm;
  for (const [, a, removed = "1", b, added = "1"] of diff.matchAll(hunk)) {
    // A zero-length hunk starts just after the numbered line.
    const end = Number(b) + (added === "0" ? 1 : 0);
    while (to < end) origin[to++] = from++;
    from = Number(a) + (removed === "0" ? 1 : Number(removed));
    to = end + Number(added);
  }
  while (to < after.length) origin[to++] = from++;
  return { before, after, origin, used: new Set(origin) };
}

// Lines numbered from 1, without the whitespace that the diff ignores too.
const lines = code => ["", ...code.split("\n")].map(line => line.replace(/\s/g, ""));

// A block that moved inside its file shows up as removed and written again.
function followMove({ before, after, origin, used }, { start, end }) {
  // The first and last line can belong to the match only in part.
  const first = start + 1, size = end - start - 1;
  for (let at = 1; at + size <= before.length; at++) {
    let same = 0;
    while (same < size && before[at + same] === after[first + same]) same++;
    if (same < size) continue;
    const free = Array.from({ length: size }, (_, i) => i).filter(i => !used.has(at + i));
    if (free.length * 2 <= size) continue;
    for (const i of free) {
      origin[first + i] = at + i;
      used.add(at + i);
    }
    return;
  }
}

// The base lines that one side of a match came from, or nothing if it is new.
function cameFrom(file, side) {
  const { before, origin, used } = file;
  const kept = () => {
    const found = [];
    for (let n = side.start; n <= side.end; n++) if (origin[n]) found.push(n);
    return found;
  };
  const enough = found => found.length * 2 > side.end - side.start + 1;
  let found = kept();
  if (!enough(found)) {
    followMove(file, side);
    found = kept();
    if (!enough(found)) return;
  }
  let low = Infinity, high = 0;
  for (const n of found) {
    low = Math.min(low, origin[n]);
    high = Math.max(high, origin[n]);
  }
  // Lines written at an edge replace the base lines removed there.
  const above = found[0] - side.start, below = side.end - found.at(-1);
  if (above) while (low > 1 && !used.has(low - 1)) low--;
  if (below) while (high < before.length - 1 && !used.has(high + 1)) high++;
  return { low, high, above, below };
}

const code = block => block.filter(line => line && !/^(\/\/|\/\*|\*|\{\/\*)/.test(line));

// How many lines of code two blocks have in common, in the same order.
function sharedLines(a, b) {
  const [x, y] = [code(a), code(b)];
  let start = 0, left = x.length, right = y.length;
  while (start < left && start < right && x[start] === y[start]) start++;
  while (left > start && right > start && x[left - 1] === y[right - 1]) left--, right--;
  const best = new Uint32Array(right - start + 1);
  for (let i = start; i < left; i++) {
    let diagonal = 0;
    for (let j = start; j < right; j++) {
      const above = best[j - start + 1];
      best[j - start + 1] = x[i] === y[j] ? diagonal + 1 : Math.max(above, best[j - start]);
      diagonal = above;
    }
  }
  return start + x.length - left + best[right - start];
}

// Whether most of a block now stands twice in its file where it stood once. Git
// can't tell which of the two is the old one, and can even trace half of each, so
// this counts lines and doesn't ask the trace.
function isDoubled({ before, after }, { start, end }) {
  const count = list => list.reduce((all, line) => all.set(line, (all.get(line) ?? 0) + 1), new Map());
  const [then, now] = [count(before), count(after)];
  const block = code(after.slice(start, end + 1));
  const risen = block.filter(line => now.get(line) > (then.get(line) ?? 0));
  // The other copy stands close together. Look at each stretch twice as long as the
  // block, so a brace here and a tag there don't add up to a copy.
  const again = new Set(risen);
  return [after.slice(1, start), after.slice(end + 1)].some(rest => rest.some((line, at) =>
    again.has(line) && sharedLines(risen, rest.slice(at, at + block.length * 2)) * 2 > block.length));
}

// Old code stays old when more than half of both sides was there before, and the
// two places had at least as many lines in common before as they have now.
function isOld(files, sides) {
  const [a, b] = files;
  if (!a || !b) return false;
  const [x, y] = files.map((file, i) => cameFrom(file, sides[i]));
  if (!x || !y) return false;
  const now = sharedLines(...files.map(({ after }, i) => after.slice(sides[i].start, sides[i].end + 1)));
  // A line added next to an old copy can equal the old line beside it, so the match
  // starts or ends on the new one. Look that far past the edge, on one side only:
  // lines written on both sides are new shared code.
  const before = (file, from, up, down) =>
    file.before.slice(Math.max(1, from.low - (up ? from.above : 0)), from.high + 1 + (down ? from.below : 0));
  return [[0, 0], [0, 1], [1, 0], [1, 1]].some(([up, down]) =>
    sharedLines(before(a, x, up, down), before(b, y, !up, !down)) >= now);
}

// The check worked and the answer is no.
class Blocked extends Error {}

function checkCopies(originals, matches) {
  // Only pair deleted paths with added ones. Git can recognize a move even
  // when relative imports change. A copy beside its source is never a rename.
  const moves = git("diff", "--name-status", "-z", "--find-renames=50%", "--diff-filter=R",
    base, head, "--", "app", "server", "shared").toString().split("\0");
  const source = new Map();
  for (let i = 0; i < moves.length - 1; i += 3) source.set(moves[i + 2], moves[i + 1]);
  const old = new Map([...originals.values()].map(file => [file.path, file]));
  const traced = new Map();
  function history(file) {
    if (!traced.has(file.path)) {
      const original = old.get(source.get(file.path) ?? file.path);
      traced.set(file.path, original && trace(original, file));
    }
    return traced.get(file.path);
  }
  const added = matches.filter(sides => !isOld(sides.map(history), sides));
  // Where a file already has a new copy named, a doubled block there may be the old one.
  const named = new Set(added.flat().map(f => f.path));
  added.push(...matches.filter(sides =>
    sides.some(f => !named.has(f.path) && isDoubled(history(f), f))));
  for (const pair of added.slice(0, 100)) {
    console.error("New duplication", ...pair.map(f => JSON.stringify(f.path) + ":" + f.start));
  }
  if (added.length) throw new Blocked("New duplication must be removed");
}

const base = process.argv[2];
if (!/^[0-9a-f]{40}$/.test(base)) throw Error("Expected a full base commit SHA");
const head = git("rev-parse", "HEAD").toString().trim();
git("merge-base", "--is-ancestor", base, head);
const limit = ref => JSON.parse(git("show", ref + ":" + baseline)).duplication;
const dir = mkdtempSync(join(tmpdir(), "duplication-"));
try {
  const original = scan(base, dir, "base");
  const current = scan(head, dir, "head");
  const before = original.matches.length;
  const after = current.matches.length;
  console.log(`jscpd copies: base ${before}, head ${after}`);
  // The first PR measures the base too, even though it predates the field.
  const recorded = limit(base);
  const initial = recorded === undefined && !git("ls-tree", base, "tools/duplication").length;
  if (!initial && recorded !== before) throw new Blocked("Stale duplication limit on base");
  checkCopies(original.files, current.matches);
  if (limit(head) !== after) throw new Blocked(`In ${baseline} set duplication to ${after}`);
} catch (error) {
  // The message says what to do. Only a fault in the check itself needs its stack.
  if (!(error instanceof Blocked)) throw error;
  console.error(error.message);
  process.exitCode = 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
