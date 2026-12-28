import assert from "node:assert/strict";
import { test } from "node:test";

import { turnOnRoot } from "./simulated-root.ts";

type Reply = { says: string | Error; takes?: number };
const minute = 60_000;

/** A made-up phone and clock: what `adb root` says, then each user number. The last one repeats. */
function phone(root: Reply, ...users: Reply[]) {
  let time = 0;
  const asked: { words: string; at: number; timeout: number }[] = [];
  const adb = (words: string[], timeout: number) => {
    asked.push({ words: words.join(" "), at: time, timeout });
    const reply = words[0] === "root" ? root : users.length > 1 ? users.shift() : users[0];
    assert.ok(reply, "The phone wasn't expected to be asked for its user.");
    time += reply.takes ?? 10;
    if (reply.says instanceof Error) throw reply.says;
    return reply.says;
  };
  const pause = (ms: number) => {
    time += ms;
    return Promise.resolve();
  };
  return { asked, time: () => time, turnOn: () => turnOnRoot(adb, minute, () => time, pause) };
}
const lost = new Error(
  "Command failed: adb -s emulator-5554 root\nadb: unable to connect for root: closed\n",
);
const normal = "restarting adbd as root\n";

await test("a lost reply doesn't stop the run when the phone did turn on root", async () => {
  const away = new Error("error: closed");
  const one = phone({ says: lost }, { says: "2000\n" }, { says: away }, { says: "0\n" });
  await one.turnOn();
  const words = one.asked.map((each) => each.words);
  assert.deepEqual(words, ["root", "shell id -u", "shell id -u", "shell id -u"]);
});

await test("a normal reply still waits until the phone is back as root", async () => {
  const one = phone({ says: normal }, { says: "2000\n" }, { says: "0\n" });
  await one.turnOn();
  assert.equal(one.asked.length, 3);
});

await test("a phone that never turns on root stops the run at the minute, and says why", async () => {
  const refusal = "adbd cannot run as root in production builds\n";
  const refused = phone({ says: refusal }, { says: "2000\n" });
  await assert.rejects(refused.turnOn(), /60 seconds[^]*cannot run as root[^]*Its user: 2000/);
  assert.equal(refused.time(), minute);
  const never = phone({ says: lost }, { says: "2000\n" });
  await assert.rejects(never.turnOn(), /for root: closed[^]*Its user: 2000/);
});

await test("any other fault from adb stops the run at once", async () => {
  const one = phone({ says: new Error("error: device 'emulator-5554' not found") });
  await assert.rejects(one.turnOn(), /not found/);
  assert.equal(one.asked.length, 1);
});

await test("no command gets more time than what is left of the one minute", async () => {
  const slow = { says: "2000\n", takes: 25_000 };
  const one = phone({ says: normal, takes: 20_000 }, slow);
  await assert.rejects(one.turnOn(), /Its user: 2000/);
  assert.equal(one.asked.length, 3);
  for (const { at, timeout } of one.asked) assert.equal(timeout, minute - at);
});

await test("root that shows up after the minute doesn't count", async () => {
  const late = phone({ says: normal }, { says: "0\n", takes: 90_000 });
  await assert.rejects(late.turnOn(), /60 seconds[^]*Its user: 0/);
});

await test("a root request that uses up the minute stops the run without asking more", async () => {
  const one = phone({ says: lost, takes: minute });
  await assert.rejects(one.turnOn(), /for root: closed[^]*not asked/);
  assert.equal(one.asked.length, 1);
});
