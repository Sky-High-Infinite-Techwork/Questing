// Temporary, issue 573. The new taps through the real harness, with the app held, left alone, or closing its own box.
import { execFileSync } from "node:child_process";
import { globSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { phoneTools } from "../../tests/journeys/phone-journey.ts";
import { keyboardStory } from "../../tests/journeys/keyboard-log.ts";
import { appId, phones } from "../../tests/journeys/phones.ts";
import { createRelay } from "../../tests/journeys/relay.ts";

const { PHONE: device = "", APP_FILE: app = "", RUNNER_TEMP: temp = "" } = process.env;
const phone = phones.iphone(device, app);
let bad = 0;
const cases = [["plain", {}, true], ["held", { W573_HOLD: "7" }, true], ["blur", { W573_BLUR: "1" }, false], ["held", { W573_HOLD: "7" }, true], ["plain", {}, true]] as const;
for (const [at, [name, extra, passes]] of cases.entries()) {
  const proof = join(temp, "out", `${at}-${name}`);
  mkdirSync(proof, { recursive: true });
  const world = { serverUrl: "", databaseUrl: "", textsFile: join(proof, "none"), serverLog: () => "", stop: () => undefined };
  const tools = phoneTools({ device, phone, world, relay: createRelay("http://127.0.0.1:1"), proof } as never);
  phone.installFresh();
  const inject = Object.fromEntries(Object.entries({ DYLD_INSERT_LIBRARIES: join(temp, "watch.dylib"), W573_OUT: join(proof, "watch.txt"), ...extra }).map(([k, v]) => [`SIMCTL_CHILD_${k}`, v]));
  execFileSync("xcrun", ["simctl", "launch", device, appId], { env: { ...process.env, ...inject } });
  console.log(`=== ${at} ${name}, should ${passes ? "pass" : "fail"}`);
  const from = Date.now();
  let ended = "passed";
  await tools.taps("accounts/sign-up.yaml", { FIRST_NAME: "Robin", LAST_NAME: "Hale", PHONE: "3075550120" }).catch((e: Error) => (ended = `failed: ${e.message}`));
  if ((ended === "passed") !== passes) bad++;
  console.log(`=== ${at} ${name} ${ended} after ${(Date.now() - from) / 1000} s`);
  console.log(readFileSync(join(proof, "watch.txt"), "utf8").split("\n").filter((l) => l && !l.startsWith("    ")).join("\n"));
  for (const f of globSync("**/device-simulator.log", { cwd: proof })) console.log("STORY\n" + keyboardStory(readFileSync(join(proof, f), "utf8")).join("\n"));
  for (const f of globSync("**/maestro.log", { cwd: proof })) console.log("MAESTRO\n" + readFileSync(join(proof, f), "utf8").split("\n").filter((l) => /(RUNNING|COMPLETED|SKIPPED|FAILED)$/.test(l)).slice(-30).join("\n"));
}
process.exitCode = bad;
