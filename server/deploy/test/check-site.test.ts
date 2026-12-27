import assert from "node:assert/strict";
import { test } from "node:test";

import { checkSite, checkTestSite } from "./check-site.ts";

// Built from pieces, so no scanner mistakes it for a real key.
const livePaymentKey = ["sk", "live", "madeUp"].join("_");
const ready = {
  QUESTING_SITE: "test",
  DATABASE_URL: "postgresql://questing@db.example.com/questing",
  TEST_DATA_ROUND: "1",
  TEST_INBOX_PASSWORD: "sixteen-letters!",
};

await test("a test site starts, and so does a server on your own machine with no setting", () => {
  checkSite(ready);
  checkSite({ QUESTING_SITE: "test", NODE_ENV: "production" });
  checkSite({ NODE_ENV: "development" });
});

await test("a built server must be told which site it is", () => {
  assert.throws(() => {
    checkSite({ NODE_ENV: "production" });
  }, /Set QUESTING_SITE to test or live/);
  assert.throws(() => {
    checkSite({ QUESTING_SITE: "", NODE_ENV: "production" });
  }, /Set QUESTING/);
  assert.throws(() => {
    checkSite({ QUESTING_SITE: "Test" });
  }, /exactly test or live/);
});

await test("the live site refuses to run on stand-ins", () => {
  assert.throws(() => {
    checkSite({ QUESTING_SITE: "live" });
  }, /no real service for: payments, texts/);
});

await test("a test site refuses a live key in any setting, and never repeats it", () => {
  for (const value of [livePaymentKey, `key=${livePaymentKey}`, livePaymentKey.toUpperCase()]) {
    assert.throws(
      () => {
        checkSite({ ...ready, SOME_KEY: value });
      },
      ({ message }: Error) => message.startsWith("SOME_KEY holds") && !message.includes(value),
    );
  }
  checkSite({ ...ready, SOME_KEY: livePaymentKey.replace("live", "test") });
});

await test("an inbox password needs 16 characters", () => {
  const short = { ...ready, TEST_INBOX_PASSWORD: ready.TEST_INBOX_PASSWORD.slice(1) };
  assert.throws(() => {
    checkSite(short);
  }, /TEST_INBOX_PASSWORD is too short/);
});

await test("the database steps run only for a test site with every setting", () => {
  assert.deepEqual(checkTestSite(ready), { databaseUrl: ready.DATABASE_URL, round: "1" });
  for (const site of [undefined, "live"]) {
    assert.throws(() => checkTestSite({ ...ready, QUESTING_SITE: site }), /only for a test site/);
  }
  assert.throws(() => checkTestSite({ ...ready, SOME_KEY: livePaymentKey }), /holds a live key/);
  for (const name of ["DATABASE_URL", "TEST_DATA_ROUND", "TEST_INBOX_PASSWORD"]) {
    assert.throws(() => checkTestSite({ ...ready, [name]: "" }), new RegExp(`Set ${name}`));
  }
});

await test("the database address must be the direct one", () => {
  const pooled = ready.DATABASE_URL.replace("db.", "db-pooler.");
  assert.throws(
    () => checkTestSite({ ...ready, DATABASE_URL: pooled }),
    /Turn "Connection pooling" off/,
  );
});
