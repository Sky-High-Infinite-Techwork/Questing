// Installs an older test app on a simulated Android phone, puts the new one over it, and proves that
// the saved data is still there and the app shows the new commit:
// `node run-android-upgrade.ts <device id> <older app file> <new app file> <folder for proof>`.
import { execFileSync } from "node:child_process";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { phones } from "../journeys/phones.ts";
import { showsWords } from "./android-screen.ts";
import { readSettings } from "./settings.ts";
import { turnOnRoot } from "./simulated-root.ts";

const [device, older, newer, proof] = parseArgs({ allowPositionals: true }).positionals;
if (!device || !older || !newer || !proof) {
  throw new Error("Give the phone's device id, the older app, the new app and a folder for proof.");
}
const { id, commit, buildNumber } = readSettings(process.env);
const phone = phones.android(device, newer);
const run = (program: string, words: string[], timeout = 180_000) =>
  execFileSync(program, words, { encoding: "utf8", timeout });
const adb = (...words: string[]) => run("adb", ["-s", device, ...words]);
const installedBuild = () =>
  Number(/versionCode=(\d+)/.exec(adb("shell", "dumpsys", "package", id))?.[1]);
const waitForVersion = (version: string) => {
  const flow = fileURLToPath(new URL("../../.maestro/phone-build/version.yaml", import.meta.url));
  const settings = ["-e", `APP_ID=${id}`, "-e", `VERSION_LINE=App ${version}.*`];
  execFileSync("maestro", ["--device", device, "test", ...settings, flow], {
    stdio: "inherit",
    timeout: 600_000,
  });
};
/** The older app can open on a screen that is gone from this code, so no taps from here fit it. */
async function waitForAnyWords() {
  const latest = Date.now() + 120_000;
  let screen = "";
  while (!showsWords(screen, id)) {
    if (Date.now() > latest) throw new Error(`The older app showed no words. Last seen: ${screen}`);
    await wait(2000);
    screen = adb("exec-out", "uiautomator", "dump", "/dev/tty");
  }
}

// Only a simulated phone allows this. It lets the run look inside the app's own folder.
await turnOnRoot((words, timeout) => run("adb", ["-s", device, ...words], timeout));
phone.setReduceMotion(true);
phones.android(device, older).installFresh();
const olderBuild = installedBuild();
if (!(olderBuild < buildNumber)) {
  throw new Error(`Build ${String(olderBuild)} isn't older than build ${String(buildNumber)}.`);
}
phone.openApp();
await waitForAnyWords();
const saved = `/data/data/${id}/files/saved-by-build-${String(olderBuild)}`;
adb("shell", `mkdir -p ${saved}`);
phone.closeApp();

adb("install", "-r", newer);
if (installedBuild() !== buildNumber) throw new Error("The new build isn't the one on the phone.");
phone.openApp();
// The line has the short commit on screen, and spells it out for a screen reader.
const short = commit.slice(0, 7);
waitForVersion(`(${short}|${short.toUpperCase().split("").join(" ")})`);
adb("shell", `ls -d ${saved}`); // Fails when the folder is gone.
phone.screenshot(`${proof}/welcome.png`);
console.info(
  `Build ${String(buildNumber)} went over build ${String(olderBuild)} and kept its data.`,
);
