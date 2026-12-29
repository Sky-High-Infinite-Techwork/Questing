// The real server offers the switches for unfinished features, only to someone signed in.
import assert from "node:assert/strict";

import { serverJourney } from "../server-journey.ts";

await serverJourney("the switches need a sign-in", async ({ send }) => {
  const answer = await send("loadFlags", {});
  assert.equal(answer.ok ? "ok" : answer.code, "not_signed_in");
});
