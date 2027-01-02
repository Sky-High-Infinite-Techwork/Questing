import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { twoFingersOnAndroid } from "../tests/journeys/phones.ts";

const cell = process.argv[2] ?? "";
const adb = (...words: string[]) => {
  try {
    return execFileSync("adb", words, { maxBuffer: 1e8, timeout: 120_000 }).toString();
  } catch (error) {
    return `FAILED ${words.join(" ")} ${String(error).slice(0, 300)}`;
  }
};
const show = (name: string, text: string) => console.log(`--- ${name}\n${text}`);
const matching = (text: string, like: RegExp) =>
  text.split("\n").filter((line) => like.test(line)).map((line) => line.slice(0, 260)).slice(0, 60).join("\n");

async function box(name: string) {
  adb("shell", "am", "force-stop", "com.google.android.settings.intelligence");
  adb("shell", "am", "start", "-a", "android.settings.APP_SEARCH_SETTINGS");
  await wait(12_000);
  const look = () => {
    adb("shell", "uiautomator", "dump", "/sdcard/d.xml");
    return adb("shell", "cat", "/sdcard/d.xml");
  };
  let seen = look();
  const edit = /class="android.widget.EditText"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(seen);
  if (edit) {
    const [, a, b, c, d] = edit.map(Number);
    adb("shell", "input", "tap", String((a! + c!) / 2), String((b! + d!) / 2));
    await wait(8_000);
    seen = look();
  }
  const keys = adb("shell", "dumpsys", "input_method");
  console.log(`RESULT ${cell} ${name}: box ${edit ? "yes" : "no"}, keyboard shown ${/mInputShown=true/.test(keys)}, lesson ${/stylus/i.test(seen)}`);
  show("words", [...seen.matchAll(/text="([^"]+)"/g)].map((m) => m[1]).join(" | "));
  show("input_method", matching(keys, /stylus|handwrit|tooltype/i));
  adb("shell", "input", "keyevent", "HOME");
  await wait(3_000);
}

await wait(30_000);
const devices = adb("shell", "getevent", "-pl");
show("touch screen", /add device \d+:[^\n]*\n\s+name:\s+"virtio_input_multi_touch_1"[\s\S]*?(?=add device|$)/.exec(devices)?.[0] ?? devices);
show("settings", matching(adb("shell", "settings list secure; settings list global; settings list system"), /stylus|handwrit/i));
show("gboard", matching(adb("shell", "dumpsys", "package", "com.google.android.inputmethod.latin"), /versionName/));
if (cell === "setting-off") adb("shell", "settings", "put", "secure", "stylus_handwriting_enabled", "0");
await box("before");
if (cell !== "none") {
  let touches = twoFingersOnAndroid(devices);
  // One event is 24 bytes, each as four characters: 16 of time, then type, code and value.
  const byte = (value: number) => `\\${value.toString(8).padStart(3, "0")}`;
  const event = (type: number, code: number, value: string) =>
    byte(0).repeat(16) + byte(type) + byte(0) + byte(code & 255) + byte(code >> 8) + value;
  const zero = "\\000\\000\\000\\000";
  if (cell === "no-button") {
    const before = touches.length;
    touches = touches.replaceAll(event(1, 0x14a, "\\001\\000\\000\\000"), "").replaceAll(event(1, 0x14a, zero), "");
    console.log("button taken out, characters:", before - touches.length);
  }
  if (cell === "finger") {
    const before = touches.length;
    // After each finger's ID, its kind.
    for (const id of ["\\001", "\\002"]) {
      const start = event(3, 0x39, `${id}\\000\\000\\000`);
      touches = touches.replaceAll(start, start + event(3, 0x37, zero));
    }
    console.log("kind put in, characters:", touches.length - before);
  }
  writeFileSync("/tmp/t.sh", touches);
  adb("push", "/tmp/t.sh", "/data/local/tmp/t.sh");
  adb("logcat", "-c");
  console.log(adb("shell", "su", "0", "sh", "/data/local/tmp/t.sh"));
  await wait(3_000);
  show("input", matching(adb("shell", "dumpsys", "input"), /stylus|tooltype|toolType|multi_touch_1|Sources:/i));
  adb("shell", "input", "keyevent", "HOME");
  await wait(3_000);
}
await box("after");
await box("after again");
show("log", matching(adb("logcat", "-d"), /stylus|handwrit/i));
show("settings after", matching(adb("shell", "settings list secure"), /stylus|handwrit/i));
