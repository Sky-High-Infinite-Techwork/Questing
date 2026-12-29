// The test site's inbox over real requests: the password, the lock for one visitor, and a code showing.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import { assertWorked, robin, tokenIn } from "../accounts/people.ts";
import { startPostgres } from "../postgres.ts";
import { createSend, serverJourney } from "../server-journey.ts";
import { assertLacks, assertShows, codeOn } from "./inbox-page.ts";
import { deploy, hostSettings, withSite } from "./setup.ts";

await test("a sign-up code shows in the inbox, only to someone with the password, and it works", async () => {
  const postgres = await startPostgres();
  const settings = hostSettings(postgres.url);
  try {
    const deployed = deploy(settings);
    assert.ok(deployed.ok, deployed.log);

    await withSite(settings, async (url) => {
      const send = createSend(url);
      assertWorked(await send("requestSignUpCode", robin));

      const show = async (path = "/test-inbox", cookie = "") => {
        const page = await fetch(url + path, { headers: { Cookie: cookie } });
        assert.equal(page.status, 200);
        assert.match(page.headers.get("cache-control") ?? "", /no-store/);
        return page.text();
      };
      const open = (password: string, address: string) =>
        fetch(`${url}/test-inbox/open`, {
          method: "POST",
          redirect: "manual",
          // The second one is what a visitor can make up. It must change nothing.
          headers: { "CF-Connecting-IP": address, "X-Forwarded-For": String(Math.random()) },
          body: new URLSearchParams({ password }),
        });
      const goesTo = async (answer: Promise<Response>) => (await answer).headers.get("location");

      assert.equal((await open("x".repeat(3000), "192.0.2.3")).status, 400);

      const door = await show();
      assertShows(door, /noindex/);
      assertShows(door, /type="password"/);
      assertLacks(door, /307-555-0120/);
      const madeUp = await show("/test-inbox", "__Host-test-inbox=1.made-up");
      assertLacks(madeUp, /307-555-0120/);

      for (let i = 0; i < 4; i++) {
        assert.equal(await goesTo(open("wrong", "192.0.2.1")), "/test-inbox?answer=wrong");
      }
      assert.equal(await goesTo(open("wrong", "192.0.2.1")), "/test-inbox?answer=locked");
      const right = settings.TEST_INBOX_PASSWORD ?? "";
      const stillLocked = await open(right, "192.0.2.1");
      assert.equal(stillLocked.headers.get("location"), "/test-inbox?answer=locked");
      assert.equal(stillLocked.headers.get("set-cookie"), null);
      assertShows(await show("/test-inbox?answer=locked"), /Wait 15 minutes/);

      const opened = await open(right, "192.0.2.2");
      assert.equal(opened.headers.get("location"), "/test-inbox");
      const cookie = opened.headers.get("set-cookie") ?? "";
      assert.match(cookie, /HttpOnly; Secure; SameSite=Strict/);
      const inbox = await show("/test-inbox", cookie.split(";")[0]);
      assertShows(inbox, /307-555-0120/);
      const token = tokenIn(await send("signUp", { ...robin, code: codeOn(inbox) }));

      const upload = { questId: null, file: { contentType: "image/jpeg", sizeBytes: 1 } };
      const tap = { requestId: randomUUID(), happenedAt: new Date().toISOString() };
      const photo = await send("startUpload", upload, { token, tap });
      assertWorked(photo);
      const { uploadUrl } = photo.data as { uploadUrl: string };
      assert.equal(new URL(uploadUrl).origin, settings.RENDER_EXTERNAL_URL);

      assert.match(await (await fetch(`${url}/robots.txt`)).text(), /Disallow: \//);
    });
  } finally {
    postgres.stop();
  }
});

await serverJourney("a server with no inbox password has no inbox", async ({ serverUrl }) => {
  assert.equal((await fetch(`${serverUrl}/test-inbox`)).status, 404);
  const form = { method: "POST", body: new URLSearchParams({ password: "" }) };
  assert.equal((await fetch(`${serverUrl}/test-inbox/open`, form)).status, 404);
});
