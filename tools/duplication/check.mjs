// Compare committed product code with the trusted CI base, never a PR-supplied clone list.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";

const baseline = "metrics/speed-baseline.json";
const git = (...args) => execFileSync("git", args, { maxBuffer: 32 * 1024 * 1024 });
const read = (path) => JSON.parse(readFileSync(path, "utf8"));

function sources(ref, cwd, paths) {
  // Materialize only blobs. No checkout filters, symlinks, local config or ignore files.
  const files = new Map();
  const tree = git("ls-tree", "-rz", ref, "--", "app", "server", "shared").toString();
  for (const entry of tree.split("\0")) {
    const tab = entry.indexOf("\t");
    const path = entry.slice(tab + 1);
    if (paths && !paths.has(path)) continue;
    if (!/\.[cm]?[jt]sx?$/.test(path) || /\.(test|spec)\.[^.]+$/.test(path)) continue;
    const [mode, , id] = entry.slice(0, tab).split(" ");
    if (!mode.startsWith("100")) throw Error("Expected a regular source file");
    const code = new TextDecoder("utf-8", { fatal: true }).decode(git("cat-file", "blob", id));
    if (/jscpd:ignore/i.test(code)) throw Error("Inline jscpd suppression in " + JSON.stringify(path));
    const name = String(files.size).padStart(8, "0") + extname(path);
    files.set(name, { path, id });
    writeFileSync(join(cwd, name), code);
  }
  return files;
}

function scan(ref, dir, base, paths) {
  const cwd = join(dir, base ? "base" : "head");
  mkdirSync(cwd);
  const files = sources(ref, cwd, paths);
  const groups = join(dir, "groups.json");
  // Invoke only the separately locked CLI. Never search PATH or the root workspace.
  const result = spawnSync(process.execPath, [
    join(import.meta.dirname, "node_modules/jscpd/run-jscpd.js"),
    "--min-lines", "10", "--min-tokens", "60", "--mode", "weak",
    // Keep TS annotations in the token stream, including for TS ↔ TSX matches.
    "--cross-formats", "typescript,tsx;javascript,jsx",
    // Cover every blob within the Git read limit instead of silently skipping large files.
    "--max-lines", "33554432", "--max-size", "33554432",
    "--fail-on-empty", "--no-gitignore", "--reporters", "json", "--output", "report",
    "--baseline", groups, ...(base ? ["--update-baseline"] : []), ".",
  ], { cwd, timeout: 60000 });
  if (result.status !== 0) throw Error("jscpd failed or scanned no source files");
  const { duplicates, statistics: { total } } = read(join(cwd, "report/jscpd-report.json"));
  if (!Array.isArray(duplicates) || duplicates.length !== total.clones ||
      !Number.isInteger(total.sources) || total.sources <= 0 ||
      duplicates.some(d => typeof d.isNew !== "boolean" ||
        !Number.isSafeInteger(d.tokens) || d.tokens <= 0 ||
        [d.firstFile, d.secondFile].some(f => !files.has(f.name) ||
          !Number.isSafeInteger(f.start) || !Number.isSafeInteger(f.end) ||
          f.start < 1 || f.end < f.start || f.end > 33554432))) {
    throw Error("Invalid jscpd report");
  }
  if (base) {
    const counts = Object.values(read(groups).fingerprints);
    if (counts.some(n => !Number.isSafeInteger(n) || n <= 0) ||
        counts.reduce((a, b) => a + b, 0) !== total.clones) throw Error("Invalid jscpd groups");
  } else if (duplicates.filter(d => d.isNew).length !== total.newClones) {
    throw Error("Inconsistent jscpd report");
  }
  return duplicates.map(({ firstFile, secondFile, tokens, isNew }) => ({
    sides: [firstFile, secondFile].map(f => ({ ...files.get(f.name), start: f.start, end: f.end })),
    tokens, isNew,
  }));
}

// Count lines of this particular old range that survived in the new range.
// Compare blobs so attributes, filters and working tree edits cannot steer the diff.
function retainedLines(old, current) {
  const diff = git("diff", "--no-ext-diff", "--no-textconv", "--text", "-w", "-U0", old.id, current.id).toString();
  let from = 1, to = 1, retained = 0;
  function countUntil(end) {
    const offset = to - from;
    const first = Math.max(from, old.start, current.start - offset);
    const last = Math.min(end, old.end, current.end - offset);
    retained += Math.max(0, last - first + 1);
  }
  // A zero-length hunk starts just after the numbered line.
  const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm;
  for (const [, a, removed = "1", b, added = "1"] of diff.matchAll(hunk)) {
    countUntil(Number(a) - (removed === "0" ? 0 : 1));
    from = Number(a) + Math.max(1, Number(removed));
    to = Number(b) + Math.max(1, Number(added));
  }
  countUntil(old.end);
  return retained;
}

function checkCopies(before, after) {
  // Only pair deleted paths with added ones. Git can recognize a move even
  // when relative imports change. A copy beside its source is never a rename.
  const moves = git("diff", "--name-status", "-z", "--find-renames=50%", "--diff-filter=R",
    base, head, "--", "app", "server", "shared").toString().split("\0");
  const renamed = new Map();
  for (let i = 0; i < moves.length - 1; i += 3) renamed.set(moves[i + 1], moves[i + 2]);

  const destination = path => renamed.get(path) ?? path;
  const originals = new Map();
  for (const { sides } of before) {
    for (const { path } of sides) originals.set(destination(path), path);
  }

  // With three or more occurrences jscpd reports only some pairs. A deletion,
  // edit or rename can change its choice. Verify a disputed pair in isolation
  // against the original blobs, with the same detector and thresholds.
  const key = paths => JSON.stringify(paths.sort());
  const pairs = Map.groupBy(after, m => key(m.sides.map(f => f.path)));
  const previous = Map.groupBy(before, m => key(m.sides.map(f => destination(f.path))));
  const added = [];
  for (const [id, matches] of pairs) {
    const unmatched = newCopies(previous.get(id) ?? [], matches, renamed, false);
    if (!unmatched.length) continue;
    const paths = new Set(matches[0].sides.map(f => originals.get(f.path)));
    // Only known paths qualify, and only if another file could have hidden a pair.
    if (!paths.has(undefined) && originals.size > paths.size) {
      const prior = scan(base, mkdtempSync(join(dir, "pair-")), true, paths);
      // Recheck the entire pair, including any direct matches. A fragment
      // cannot spend the same tokens twice or borrow another pair's budget.
      if (!newCopies(prior, matches, renamed, true).length) continue;
    }
    added.push(...unmatched);
    if (added.length >= 10) break;
  }
  for (const pair of added.slice(0, 10)) {
    console.error("New duplication", ...pair.map(f => JSON.stringify(f.path) + ":" + f.start));
  }
  if (added.length) throw Error("New duplication must be removed");
}

function newCopies(before, after, renamed, verifyRanges) {
  // An edit can split a single match. Charge each surviving fragment against its
  // own old pair, never against a total freed by removing an unrelated copy.
  const added = [];
  // Reserve unchanged matches first, before assigning split fragments.
  after.sort((a, b) => Number(a.isNew) - Number(b.isNew));
  for (const { sides: [a, b], tokens, isNew } of after) {
    function survives(old, current) {
      if ((renamed.get(old.path) ?? old.path) !== current.path) return false;
      // A similar file alone does not establish that the old range moved.
      // Check the range for edited moves as well as changed fingerprints.
      const editedMove = old.path !== current.path && old.id !== current.id;
      if (!verifyRanges && !isNew && !editedMove) return true;
      return retainedLines(old, current) * 2 > current.end - current.start + 1;
    }
    const old = before.find(({ sides: [x, y], tokens: left }) => (isNew ? left >= tokens : left === tokens) &&
      ((survives(x, a) && survives(y, b)) || (survives(x, b) && survives(y, a))));
    if (old) old.tokens -= tokens;
    else added.push([a, b]);
  }
  return added;
}

const base = process.argv[2];
if (!/^[0-9a-f]{40}$/.test(base)) throw Error("Expected a full base commit SHA");
const head = git("rev-parse", "HEAD").toString().trim();
git("merge-base", "--is-ancestor", base, head);
const limit = ref => JSON.parse(git("show", ref + ":" + baseline)).duplication;
const dir = mkdtempSync(join(tmpdir(), "duplication-"));
try {
  const original = scan(base, dir, true);
  const current = scan(head, dir, false);
  const before = original.length;
  const after = current.length;
  console.log(`jscpd copies: base ${before}, head ${after}`);
  // The first PR measures the base too, even though it predates the field.
  const recorded = limit(base);
  const initial = recorded === undefined && !git("ls-tree", base, "tools/duplication").length;
  if (!initial && recorded !== before) throw Error("Stale duplication limit on base");
  checkCopies(original, current);
  if (limit(head) !== after) throw Error(`In ${baseline} set duplication to ${after}`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
