import assert from "node:assert/strict";
import { test } from "node:test";

import { waitForCalm } from "./calm.ts";

await test("a busy machine is waited for until it calms down", async () => {
  const loads = [280, 90, 12, 11.9, 5];
  await waitForCalm({ load: () => loads.shift() ?? 0, every: 1 });
  assert.deepEqual(loads, [5], "It has to stop waiting at the first load under 12.");
});

await test("a machine that never calms down doesn't hold up the journeys for good", async () => {
  let looks = 0;
  const load = () => {
    looks += 1;
    return 280;
  };
  await waitForCalm({ load, every: 5, longest: 50 });
  assert.ok(looks > 1, "It has to look more than once before it gives up.");
});
