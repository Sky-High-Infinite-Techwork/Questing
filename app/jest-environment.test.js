/* global expect, test */
const { spawnSync } = require("node:child_process");
const { mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { basename, join } = require("node:path");

const block = (ms) => `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${ms})`;

// Spend the pause before the last callbacks get a chance to run.
function busyChain(turns) {
  let work = "setTimeout(() => {}, 30000)";
  for (let turn = turns; turn > 2; turn--) work = `setImmediate(() => ${work})`;
  return `test("passes", () => { setImmediate(() => setImmediate(() => { ${block(30)}; ${work}; })); });`;
}

// A chain of immediates that ends by itself.
const chain = (turns, work = "") =>
  `test("passes", () => { let turn = 0; function next() { ${work}; if (++turn < ${turns}) setImmediate(next); } setImmediate(next); });`;

const files = {
  "long-timer": `test("passes", () => { setTimeout(() => {}, 30000); });`,
  interval: `test("passes", () => { setInterval(() => {}, 10); });`,
  chained: `test("passes", () => { setTimeout(() => { setTimeout(() => {}, 30000); }, 100); });`,
  "chained-interval": `test("passes", () => { setTimeout(() => { setInterval(() => {}, 30000); }, 100); });`,
  late: `test("passes", () => { new Promise(setImmediate).then(() => new Promise(setImmediate)).then(() => new Promise(setImmediate)).then(() => { setTimeout(() => {}, 30000); }); });`,
  // Hold the second turn past the initial 20 ms check. The third starts the leak.
  "busy-late": `test("passes", () => { setImmediate(() => setImmediate(() => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30); setImmediate(() => setTimeout(() => {}, 30000)); })); });`,
  "four-turns": busyChain(4),
  "eight-turns": busyChain(8),
  "sixteen-turns": busyChain(16),
  // Nothing holds the worker open until this deliberately unreferenced timer fires.
  "after-pause": `test("passes", () => { setTimeout(() => { setTimeout(() => {}, 30000); }, 5).unref(); });`,
  // The timer uses up the pause, so its immediates only get their turns after it.
  "chained-after-pause": `test("passes", () => { setTimeout(() => { ${block(30)}; setImmediate(() => setImmediate(() => { setTimeout(() => {}, 30000); })); }, 5).unref(); });`,
  cancelled: `test("passes", () => { clearImmediate(setImmediate(() => setTimeout(() => {}, 30000))); });`,
  endless: `test("passes", () => { function spin() { setImmediate(spin); } setImmediate(spin); });`,
  // Just past the limit on turns. The extra ones would fit into the first pause.
  "too-long": chain(10100),
  // Few turns, past the limit on time.
  "too-slow": chain(6, block(700)),
  "long-chain": chain(5000),
  many: `test("passes", () => { for (let i = 0; i < 50; i++) setTimeout(() => {}, 30000); });`,
  "failed-too": `test("fails", () => { setTimeout(() => {}, 30000); throw new Error("real fault"); });`,
  "short-timer": `test("passes", () => { setTimeout(() => {}, 16); });`,
  cleared: `test("passes", () => { clearTimeout(setTimeout(() => {}, 30000)); });`,
  "let-go": `test("passes", () => { setTimeout(() => {}, 30000).unref(); });`,
  pretend: `test("passes", () => { jest.useFakeTimers(); setTimeout(() => {}, 30000); });`,
};

test("a test file that leaves a timer running fails, and says where it started", () => {
  const folder = mkdtempSync(join(tmpdir(), "timers-"));
  try {
    for (const [name, text] of Object.entries(files))
      writeFileSync(join(folder, `${name}.test.js`), text);
    const config = {
      rootDir: folder,
      testEnvironment: require.resolve("./jest-environment"),
      transform: {},
    };
    const jest = require.resolve("jest/bin/jest");
    const { stdout } = spawnSync(
      process.execPath,
      [jest, "--ci", "--json", "--runInBand", "--forceExit", "--config", JSON.stringify(config)],
      { cwd: folder, encoding: "utf8" },
    );
    const { testResults } = JSON.parse(stdout);
    const messageOf = (name) =>
      testResults.find((file) => basename(file.name) === `${name}.test.js`)?.message;
    for (const name of [
      "long-timer",
      "interval",
      "chained",
      "chained-interval",
      "late",
      "busy-late",
      "four-turns",
      "eight-turns",
      "sixteen-turns",
      "after-pause",
      "chained-after-pause",
      "many",
      "failed-too",
    ]) {
      expect(messageOf(name)).toContain("left a timer running");
      expect(messageOf(name)).toContain(`/${name}.test.js:1:`);
    }
    for (const name of ["endless", "too-long", "too-slow"]) {
      expect(messageOf(name)).toContain("still scheduling immediates");
      expect(messageOf(name)).toContain(`/${name}.test.js:1:`);
    }
    for (const { name, message } of testResults) {
      for (const other of Object.keys(files)) {
        if (basename(name) !== `${other}.test.js`)
          expect(message).not.toContain(`/${other}.test.js:`);
      }
    }
    // One line of code that leaves many timers is named once.
    expect(messageOf("many").split("/many.test.js:1:")).toHaveLength(2);
    expect(messageOf("failed-too")).toContain("real fault");
    for (const name of ["short-timer", "cleared", "let-go", "pretend", "cancelled", "long-chain"])
      expect(messageOf(name)).toBe("");
  } finally {
    rmSync(folder, { recursive: true });
  }
});
