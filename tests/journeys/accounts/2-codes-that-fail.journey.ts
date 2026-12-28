// Every way a code can fail, and that a new one gets the person in where it should.
import assert from "node:assert/strict";
import { mkdirSync, rmdirSync } from "node:fs";

import { people } from "../seed/world.ts";
import { serverJourney } from "../server-journey.ts";
import { newestCode, textsIn } from "../texts.ts";
import {
  assertFailed,
  assertNothingLeaked,
  assertWorked,
  robin,
  tokenIn,
  withDatabase,
  wrongCode,
} from "./people.ts";

await serverJourney("wrong, old and too many codes are refused", async (world) => {
  const { send, textsFile } = world;
  const signUp = (code: string) => send("signUp", { ...robin, code });
  const newCode = async () => {
    assertWorked(await send("requestSignUpCode", robin));
    return newestCode(textsFile, robin.phone);
  };

  const guessed = await newCode();
  for (let tries = 1; tries <= 5; tries += 1) {
    assertFailed(await signUp(wrongCode(guessed)), "wrong_code");
  }
  assertFailed(await signUp(guessed), "code_expired");

  const old = await newCode();
  await withDatabase(world.databaseUrl, (db) =>
    db.loginCode.updateMany({
      where: { phone: robin.phone },
      data: { expiresAt: new Date(Date.now() - 1000) },
    }),
  );
  assertFailed(await signUp(old), "code_expired");

  const right = await newCode();
  assertFailed(await signUp(wrongCode(right)), "wrong_code");
  const token = tokenIn(await signUp(right));

  // Codes 4 and 5 of the 5 a number gets in an hour.
  const { phone } = robin;
  assertWorked(await send("requestLogInCode", { phone }));
  assertWorked(await send("requestLogInCode", { phone }));
  assertFailed(await send("requestLogInCode", { phone }), "too_many_tries");
  assert.equal(textsIn(textsFile).length, 5, "the refused one was never texted");

  // The last code still works, and other people are not held up.
  const loggedIn = await send("logIn", { phone, code: newestCode(textsFile, phone) });
  assertWorked(await send("requestLogInCode", { phone: people.sam.phone }));
  await assertNothingLeaked(world, [token, tokenIn(loggedIn)]);
});

await serverJourney("a text that can't be sent says so, and the next one works", async (world) => {
  const { send, textsFile, databaseUrl } = world;
  // A folder where the file should be, so the stand-in can't deliver.
  mkdirSync(textsFile);
  assertFailed(await send("requestSignUpCode", robin), "text_not_sent");
  assert.equal(await withDatabase(databaseUrl, (db) => db.loginCode.count()), 0);
  rmdirSync(textsFile);

  assertWorked(await send("requestSignUpCode", robin));
  const code = newestCode(textsFile, robin.phone);
  await assertNothingLeaked(world, [tokenIn(await send("signUp", { ...robin, code }))]);
});
