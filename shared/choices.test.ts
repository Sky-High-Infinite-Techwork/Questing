// Checks that the shared choices and the database enums never drift apart.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import * as choices from "./choices.ts";

test("every shared choice list matches its database enum", () => {
  const schema = readFileSync(new URL("../server/prisma/schema.prisma", import.meta.url), "utf8");
  const databaseEnums = Object.fromEntries(
    [...schema.matchAll(/^enum (\w+) \{([^}]*)\}/gm)].map(([, name = "", body = ""]) => [
      name.charAt(0).toLowerCase() + name.slice(1),
      body.trim().split(/\s+/),
    ]),
  );
  const sharedChoices = Object.fromEntries(
    Object.entries(choices).map(([name, choice]) => [name, choice.options]),
  );

  assert.notEqual(Object.keys(databaseEnums).length, 0);
  assert.deepEqual(sharedChoices, databaseEnums);
});
