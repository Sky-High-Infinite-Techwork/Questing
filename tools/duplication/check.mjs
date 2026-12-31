// Compare committed product code with the trusted CI base, never a PR-supplied clone list.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";

const baseline = "metrics/speed-baseline.json";
const git = (...args) => execFileSync("git", args, { maxBuffer: 32 * 1024 * 1024 });
const read = (path) => JSON.parse(readFileSync(path, "utf8"));

function sources(ref, cwd) {
  // Materialize only blobs. No checkout filters, symlinks, local config or ignore files.
  const files = new Map();
  const tree = git("ls-tree", "-rz", ref, "--", "app", "server", "shared").toString();
  for (const entry of tree.split("\0")) {
    const tab = entry.indexOf("\t");
    const path = entry.slice(tab + 1);
    if (!/\.[cm]?[jt]sx?$/.test(path) || /\.(test|spec)\.[^.]+$/.test(path)) continue;
    const [mode, , id] = entry.slice(0, tab).split(" ");
    if (!mode.startsWith("100")) throw Error("Expected a regular source file");
    const code = new TextDecoder("utf-8", { fatal: true }).decode(git("cat-file", "blob", id));
    if (/jscpd:ignore/i.test(code)) throw Error("Inline jscpd suppression in " + JSON.stringify(path));
    const name = String(files.size).padStart(8, "0") + extname(path);
    files.set(name, path);
    writeFileSync(join(cwd, name), code);
  }
  return files;
}

function scan(ref, dir, base) {
  const cwd = join(dir, base ? "base" : "head");
  mkdirSync(cwd);
  const files = sources(ref, cwd);
  const groups = join(dir, "groups.json");
  // Invoke only the separately locked CLI. Never search PATH or the root workspace.
  const result = spawnSync(process.execPath, [
    join(import.meta.dirname, "node_modules/jscpd/run-jscpd.js"),
    "--min-lines", "10", "--min-tokens", "60", "--mode", "weak",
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
        !files.has(d.firstFile.name) || !files.has(d.secondFile.name))) {
    throw Error("Invalid jscpd report");
  }
  if (base) {
    const counts = Object.values(read(groups).fingerprints);
    if (counts.some(n => !Number.isSafeInteger(n) || n <= 0) ||
        counts.reduce((a, b) => a + b, 0) !== total.clones) throw Error("Invalid jscpd groups");
  } else {
    const added = duplicates.filter(d => d.isNew);
    if (added.length !== total.newClones) throw Error("Inconsistent jscpd report");
    for (const { firstFile, secondFile } of added.slice(0, 10)) {
      console.error("New duplication", ...[firstFile, secondFile].map(f => JSON.stringify(files.get(f.name)) + ":" + f.start));
    }
    if (added.length) throw Error("New duplication must be removed");
  }
  return total.clones;
}

const base = process.argv[2];
if (!/^[0-9a-f]{40}$/.test(base)) throw Error("Expected a full base commit SHA");
const head = git("rev-parse", "HEAD").toString().trim();
git("merge-base", "--is-ancestor", base, head);
const limit = ref => JSON.parse(git("show", ref + ":" + baseline)).duplication;
const dir = mkdtempSync(join(tmpdir(), "duplication-"));
try {
  const before = scan(base, dir, true);
  const after = scan(head, dir, false);
  console.log(`jscpd copies: base ${before}, head ${after}`);
  // The first PR measures the base too, even though it predates the field.
  const recorded = limit(base);
  const initial = recorded === undefined && !git("ls-tree", base, "tools/duplication").length;
  if (!initial && recorded !== before) throw Error("Stale duplication limit on base");
  if (after > before) throw Error("New duplication exceeds base");
  if (limit(head) !== after) throw Error(`In ${baseline} set duplication to ${after}`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
