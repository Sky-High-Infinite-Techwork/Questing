// Checks that the server's real address answers every posting action, and only for signed-in people.
import assert from "node:assert/strict";
import { test } from "node:test";

import * as contracts from "@questing/shared/actions/posting";

import { withTestDatabase } from "../../../tests/database.ts";

const actions = Object.entries(contracts).flatMap(([name, value]) =>
  "failures" in value ? [name] : [],
);

test("a made-up sign-in is refused by every posting action", () =>
  withTestDatabase(async ({ port }) => {
    // The server reads its database's address as it loads, so it loads after this is set.
    process.env.DATABASE_URL = `postgresql://postgres@127.0.0.1:${String(port)}/postgres`;
    const { POST } = await import("../../app/actions/[name]/route.ts");
    const { db } = await import("../../app/setup.ts");
    try {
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
    } finally {
      await db.$disconnect();
    }
  }));
