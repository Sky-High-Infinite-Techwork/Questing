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

const inTest = (work) => `test("passes", () => { ${work} });`;

// A chain of immediates that ends by itself.
const chain = (turns, work = "") =>
  `{ let turn = 0; const next = () => { ${work}; if (++turn < ${turns}) setImmediate(next); }; setImmediate(next); }`;

// Starts while the check is in its first pause. Nothing holds the worker open until then.
const inPause = (work) => `setTimeout(() => { ${work} }, 5).unref();`;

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
  // The limit is exact, and the same for a chain that starts during the pause.
  "at-limit": inTest(chain(10000)),
  "too-long": inTest(chain(10001)),
  "too-long-in-pause": inTest(inPause(chain(10001))),
  // Few turns, past the limit on time.
  "too-slow": inTest(chain(4, block(700))),
  "too-slow-in-pause": inTest(inPause(chain(4, block(700)))),
  // A promise in between doesn't start a new chain.
  "promise-chain": inTest(
    "(async () => { for (let turn = 0; turn < 10001; turn++) await new Promise(setImmediate); })();",
  ),
  // A timer does, and so does a new test. A long chain inside a test is that test's own business.
  "timer-between": inTest(
    "let turn = 0; const next = () => { if (++turn === 6000) setTimeout(next, 1); else if (turn < 12000) setImmediate(next); }; setImmediate(next);",
  ),
  "earlier-tests": `test("waits", async () => { for (let turn = 0; turn < 10001; turn++) await new Promise(setImmediate); }); ${inTest(chain(200))}`,
  // Only time after the last test counts.
  "slow-test": `test("waits", async () => { for (let turn = 0; turn < 4; turn++) { ${block(700)}; await new Promise(setImmediate); } ${chain(200)} });`,
  many: `test("passes", () => { for (let i = 0; i < 50; i++) setTimeout(() => {}, 30000); });`,
  "failed-too": `test("fails", () => { setTimeout(() => {}, 30000); throw new Error("real fault"); });`,
  "short-timer": `test("passes", () => { setTimeout(() => {}, 16); });`,
  cleared: `test("passes", () => { clearTimeout(setTimeout(() => {}, 30000)); });`,
  "let-go": `test("passes", () => { setTimeout(() => {}, 30000).unref(); });`,
  pretend: `test("passes", () => { jest.useFakeTimers(); setTimeout(() => {}, 30000); });`,
};

/** Runs each text as its own test file. Gives back what Jest said about each. */
function run(texts) {
  const folder = mkdtempSync(join(tmpdir(), "timers-"));
  try {
    for (const [name, text] of Object.entries(texts))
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
    return JSON.parse(stdout).testResults;
  } finally {
    rmSync(folder, { recursive: true });
  }
}

test("a test file that leaves a timer running fails, and says where it started", () => {
  const testResults = run(files);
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
  for (const name of [
    "endless",
    "too-long",
    "too-long-in-pause",
    "too-slow",
    "too-slow-in-pause",
    "promise-chain",
  ]) {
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
  for (const name of [
    "short-timer",
    "cleared",
    "let-go",
    "pretend",
    "cancelled",
    "at-limit",
    "timer-between",
    "earlier-tests",
    "slow-test",
  ])
    expect(messageOf(name)).toBe("");
});

// On its own, because an interval that is never stopped keeps going into the next file.
test("an interval that starts immediates faster than they end is still reported", () => {
  const storm = inTest(`setInterval(() => { ${block(5)}; setImmediate(() => {}); }, 1);`);
  const [{ message }] = run({ storm });
  expect(message).toContain("left a timer running");
  expect(message).toContain("/storm.test.js:1:");
});
