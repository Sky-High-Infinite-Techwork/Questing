// Checks that the server's real address answers every posting action, and only for signed-in people.
import assert from "node:assert/strict";
import { test } from "node:test";

import * as contracts from "@questing/shared/actions/posting";

import { POST } from "../../app/actions/[name]/route.ts";

const actions = Object.entries(contracts).flatMap(([name, value]) =>
  "failures" in value ? [name] : [],
);

test("a signed-out phone is refused by every posting action", async () => {
  assert.equal(actions.length, 6);
  for (const name of actions) {
    const request = new Request(`https://questing.test/actions/${name}`, {
      method: "POST",
      body: "{}",
      headers: { "content-type": "application/json", authorization: "Bearer made-up" },
    });
    const response = await POST(request, { params: Promise.resolve({ name }) });
    const { code } = (await response.json()) as { code?: string };
    assert.equal(code, "not_signed_in", name);
  }
});
