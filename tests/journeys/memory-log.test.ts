// What the phone workflow says about programs that were stopped for lack of memory. Runs the workflow's own
// words, with stand-ins for the programs they start.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";

import { parse } from "yaml";

const file = new URL("../../.github/workflows/phone-journeys.yml", import.meta.url);
const { jobs } = parse(readFileSync(file, "utf8")) as {
  jobs: Record<string, { steps?: { name?: string; run?: string }[] }>;
};
const [step, ...others] = Object.values(jobs)
  .flatMap(({ steps = [] }) => steps)
  .filter(({ run = "" }) => run.includes("dmesg"));

/** What the step prints when `sudo dmesg` does this, and other programs do what `broken` says. */
function saidWhen(dmesg: string, broken: Readonly<Record<string, string>> = {}): string {
  const at = mkdtempSync(join(tmpdir(), "memory-"));
  try {
    mkdirSync(join(at, "proof"));
    writeFileSync(join(at, "proof", "emulator.log"), "the phone's log\n");
    const sudo = `[ "$*" = dmesg ] || exit 9\n${dmesg}`;
    for (const [name, words] of Object.entries({ sudo, adb: "", free: "", ps: "", ...broken }))
      writeFileSync(join(at, name), `#!/bin/bash\n${words}\n`, { mode: 0o755 });
    // How GitHub starts a step that asks for bash.
    const { status, stdout, stderr } = spawnSync(
      "bash",
      ["--noprofile", "--norc", "-eo", "pipefail", "-c", step?.run ?? ""],
      {
        env: { PATH: `${at}${delimiter}${process.env.PATH ?? ""}`, RUNNER_TEMP: at },
        encoding: "utf8",
      },
    );
    assert.equal(status, 0, stderr);
    // The step goes on after it, whatever it found.
    assert.match(stdout, /the phone's log\n$/);
    return stdout.replace(/the phone's log\n$/, "");
  } finally {
    rmSync(at, { recursive: true });
  }
}

const stopped = "[9.1] Killed process 7 (qemu)";
const nothing = "Nothing was stopped for lack of memory.\n";
const unread =
  "This machine's own log couldn't be read, so this can't say if anything was stopped for lack of memory.\n";

await test("only a log that was read can say nothing was stopped for lack of memory", () => {
  assert.deepEqual(others, []);
  assert.equal(saidWhen("echo '[0.1] Linux version 6.8'"), nothing);
  assert.equal(saidWhen("exit 1"), unread);
  assert.equal(saidWhen("echo '[0.1] Linux version 6.8'; exit 1"), unread);
  assert.equal(saidWhen("exit 0"), unread);
  // Nothing was looked for, also with a stopped program in the log.
  for (const status of [2, 127])
    assert.equal(
      saidWhen(`echo '${stopped}'`, { grep: `cat > /dev/null; exit ${String(status)}` }),
      unread,
    );
});

await test("a program that was stopped for lack of memory is named", () => {
  for (const line of [
    // One way of saying it in each line, so each is looked for by itself.
    "[9.1] Out of memory: stopping 7 (qemu)",
    stopped,
    "[9.1] oom-kill:constraint=CONSTRAINT_NONE",
    "[9.1] qemu[7]: segfault at 0",
  ])
    assert.equal(saidWhen(`echo '[0.1] Linux version 6.8'; echo '${line}'`), `${line}\n`);
});

await test("a log that was read in part names what it held, and says there may be more", () => {
  assert.equal(
    saidWhen(`echo '${stopped}'; exit 1`),
    `${stopped}\nThe rest of this machine's own log couldn't be read, so there may be more.\n`,
  );
});
