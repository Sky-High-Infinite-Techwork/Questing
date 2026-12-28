import assert from "node:assert/strict";
import { test } from "node:test";

import { turnOnRoot } from "./simulated-root.ts";

/** A made-up phone: what `adb root` does, then what each look at the user number gives. */
function phone(root: string | Error, ...users: (string | Error)[]) {
  const asked: string[] = [];
  const adb = (...words: string[]) => {
    asked.push(words.join(" "));
    const answer = words[0] === "root" ? root : users.length > 1 ? users.shift() : users[0];
    if (answer === undefined || answer instanceof Error) throw answer ?? new Error("No answer.");
    return answer;
  };
  return { adb, asked };
}
const lostReply = new Error(
  "Command failed: adb -s emulator-5554 root\nadb: unable to connect for root: closed\n",
);

await test("a lost reply doesn't stop the run when the phone did turn on root", async () => {
  const { adb, asked } = phone(lostReply, "2000\n", new Error("error: closed"), "0\n");
  await turnOnRoot(adb, 1000, 1);
  assert.deepEqual(asked, ["root", "shell id -u", "shell id -u", "shell id -u"]);
});

await test("a normal reply still waits until the phone is back as root", async () => {
  const { adb, asked } = phone("restarting adbd as root\n", "2000\n", "0\n");
  await turnOnRoot(adb, 1000, 1);
  assert.equal(asked.length, 3);
});

await test("a phone that never turns on root stops the run, and says why", async () => {
  const refused = phone("adbd cannot run as root in production builds\n", "2000\n");
  await assert.rejects(turnOnRoot(refused.adb, 5, 1), /cannot run as root[^]*Its user: 2000/);
  const lost = phone(lostReply, "2000\n");
  await assert.rejects(turnOnRoot(lost.adb, 5, 1), /for root: closed[^]*Its user: 2000/);
});

await test("any other fault from adb stops the run at once", async () => {
  const { adb, asked } = phone(new Error("error: device 'emulator-5554' not found"), "0\n");
  await assert.rejects(turnOnRoot(adb, 1000, 1), /not found/);
  assert.deepEqual(asked, ["root"]);
});
