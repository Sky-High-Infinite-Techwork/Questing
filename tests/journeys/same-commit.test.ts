import assert from "node:assert/strict";
import { test } from "node:test";

import { checkSameCommit, type Commits } from "./same-commit.ts";
import { commitUnderTest } from "./world.ts";

const commit = "a".repeat(40);
const same: Commits = {
  "the pull request": commit,
  "the app file": commit,
  "the running app": commit,
  "the server": commit,
};

await test("four equal commits pass", () => {
  assert.doesNotThrow(() => {
    checkSameCommit(same);
  });
});

for (const who of Object.keys(same)) {
  for (const wrong of ["b".repeat(40), undefined, "", "unknown", commit.slice(0, 7)]) {
    await test(`${who} being ${wrong ?? "missing"} fails, and the message names it`, () => {
      assert.throws(
        () => {
          checkSameCommit({ ...same, [who]: wrong });
        },
        { message: new RegExp(`${who}: ${wrong || "missing"}`) },
      );
    });
  }
}

await test("four equal answers that are not commits fail", () => {
  for (const wrong of ["unknown", "local", undefined]) {
    assert.throws(() => {
      checkSameCommit({
        "the pull request": wrong,
        "the app file": wrong,
        "the running app": wrong,
        "the server": wrong,
      });
    });
  }
});

await test("a commit setting that isn't this code stops the run", (t) => {
  const before = process.env.QUESTING_COMMIT;
  t.after(() => {
    if (before === undefined) delete process.env.QUESTING_COMMIT;
    else process.env.QUESTING_COMMIT = before;
  });
  delete process.env.QUESTING_COMMIT;
  const real = commitUnderTest();
  assert.match(real, /^[0-9a-f]{40}$/);
  process.env.QUESTING_COMMIT = real;
  assert.equal(commitUnderTest(), real);
  process.env.QUESTING_COMMIT = commit;
  assert.throws(() => commitUnderTest(), /but this code is/);
});
