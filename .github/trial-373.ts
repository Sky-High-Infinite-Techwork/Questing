// Temporary, for issue 373. Freezes the simulated phone's home screen just as Maestro asks which apps are open.
import { execFileSync } from "node:child_process";
import { globSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { phoneTools } from "../tests/journeys/phone-journey.ts";
import { phones } from "../tests/journeys/phones.ts";
import { createRelay } from "../tests/journeys/relay.ts";
const [device = "", freeze = "0", proof = ""] = process.argv.slice(2);
const say = (words: string) => console.log(`TRIAL ${new Date().toISOString()} ${words}`);
mkdirSync(proof, { recursive: true });
const board = () =>
  execFileSync("ps", ["-A", "-o", "pid=,comm="]).toString().split("\n").find((l) => l.endsWith("/SpringBoard"))?.trim().split(/\s+/)[0] ?? "";
const words = () => globSync("**/xctest_runner*.log", { cwd: proof }).map((f) => readFileSync(join(proof, f), "utf8")).join("\n");
const timer = setInterval(() => {
  if (!words().includes("request: POST /deviceInfo")) return;
  clearInterval(timer);
  if (freeze === "0") return say("asked, not frozen");
  const pid = board();
  execFileSync("kill", ["-STOP", pid]);
  say(`asked, home screen ${pid} frozen for ${freeze} s`);
  setTimeout(() => { execFileSync("kill", ["-CONT", pid]); say("home screen goes on"); }, Number(freeze) * 1000);
}, 50);
const phone = phones.iphone(device, "none");
const world = { serverUrl: "", databaseUrl: "", textsFile: "/none", serverLog: () => "", stop: () => undefined };
const { taps } = phoneTools({ device, phone: { ...phone, commitInApp: () => undefined }, world, relay: createRelay("http://127.0.0.1:1", 1), proof });
let ending = "passed";
try { await taps("trial/open.yaml"); } catch (error) { ending = `failed: ${String(error)}`; }
say(`RESULT freeze=${freeze} ${ending}`);
say(`signature: list=${String(words().includes("Failed to get list of active applications"))} teardown=${String(/testHttpServer\]' failed/.test(words()))}`);
console.log(words().split("\n").filter((l) => /Failed to get list|Detected running|request: |orientation|testHttpServer\]/.test(l)).slice(0, 25).map((l) => l.slice(0, 330)).join("\n"));
for (const f of globSync("**/first-start.txt", { cwd: proof })) console.log(`TRIAL recording\n${readFileSync(join(proof, f), "utf8")}`);
clearInterval(timer);
process.exit(0);
