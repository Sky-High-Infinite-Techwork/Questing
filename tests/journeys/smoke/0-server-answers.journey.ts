// The server is up, says which commit it is, and refuses an action it does not know.
import assert from "node:assert/strict";

import { serverJourney } from "../server-journey.ts";
import { commitUnderTest } from "../world.ts";

await serverJourney("the server answers with its commit", async ({ serverUrl, send }) => {
  const answer = await fetch(`${serverUrl}/build`);
  assert.equal(answer.headers.get("cache-control"), "no-store");
  assert.deepEqual(await answer.json(), { commit: commitUnderTest() });

  const unknown = await send("noSuchAction", {});
  assert.equal(unknown.ok, false);
  assert.equal(unknown.code, "not_found");
});
