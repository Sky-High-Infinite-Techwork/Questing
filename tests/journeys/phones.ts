// What a run can do to each simulated phone. The rest of the run is the same for both.
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { globSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { relayPort } from "./relay.ts";

/** The test app's id on both phones, from app/app.config.ts. */
export const appId = "com.skyhighinfinitetechwork.questing.test";

export interface Phone {
  /** The commit written inside the built app file. */
  readonly commitInApp: () => string | undefined;
  /**
   * Turns the phone's Reduce Motion on or off. The app reads it when it opens. The taps wait for the
   * screen to stop moving, and Home's sky never does, so with it off every tap takes about 20 seconds.
   */
  readonly setReduceMotion: (isOn: boolean) => void;
  /** Puts the app on with nothing saved from before. */
  readonly installFresh: () => void;
  /** Opens the app the way a tap on its icon does. */
  readonly openApp: () => void;
  /** Closes the app fully, not just out of sight. */
  readonly closeApp: () => void;
  /** Turns the phone's own network off or on, where a simulated phone can do that. */
  readonly setNetwork: (isOn: boolean) => void;
  readonly setLook: (look: "light" | "dark") => void;
  readonly screenshot: (file: string) => void;
  /** Starts filming the screen. The answer stops it, and the film is then in the file. */
  readonly film: (file: string) => Promise<() => Promise<void>>;
  /** Spreads two fingers on the open app, turns them, and slides them up together. */
  readonly twoFingers: (proof: string) => void;
  /** Android's own count of slow frames, from zero again after each look. Empty on an iPhone. */
  readonly frameReport: () => string;
  /**
   * The top share of the screen where the phone draws its own clock and signal, with a little room.
   * It fits the phones in phone-journeys.yml, so check it again when one of those changes.
   */
  readonly statusBar: number;
  /** A picture made small enough to print in the run's log. Undefined where the machine can't. */
  readonly smallPicture: (file: string) => Buffer | undefined;
  /** False when the simulated phone itself stopped, which is never the app's fault. */
  readonly isOn: () => boolean;
  /** What the phone itself logged. Empty where Maestro already saves it. */
  readonly log: () => string;
  /** What the phone says about the app stopping by itself. It never holds more than made-up people. */
  readonly whyAppStopped: () => string;
}

/** Runs one command. The first word is the program. */
function run(...[program = "", ...words]: string[]): Buffer {
  return execFileSync(program, words, { maxBuffer: 100_000_000, timeout: 180_000 });
}

function commitOf(config: string): string | undefined {
  const { extra } = JSON.parse(config) as { extra?: { commit?: string } };
  return extra?.commit;
}

/** The touches as a list of Android's own `sendevent` commands. Maestro has one finger only. */
export function twoFingersOnAndroid(devices: string): string {
  const parts = devices.split(/^add device \d+: /m);
  // The first one belongs to the phone's own screen. The others are for screens that aren't there.
  const touch = parts.find((part) => /name:\s+"virtio_input_multi_touch_1"/.test(part)) ?? "";
  const [device] = /^\S+/.exec(touch) ?? [];
  const most = Number(/ABS_MT_POSITION_X.*?max (\d+)/.exec(touch)?.[1]);
  if (!device || !most) throw new Error(`The phone's touch screen isn't in this list:\n${devices}`);
  const lines: string[] = [];
  const send = (type: number, code: number, value: number) =>
    lines.push(`sendevent ${device} ${String(type)} ${String(code)} ${String(Math.round(value))}`);
  const [SLOT, X, Y, ID, PRESSURE] = [0x2f, 0x35, 0x36, 0x39, 0x3a];
  /** `where` gives finger 0 or 1 its place, as shares of the screen's width from the middle. */
  const move = (where: (side: -1 | 1, part: number) => readonly [number, number], steps = 6) => {
    for (let step = 0; step <= steps; step += 1) {
      for (const [finger, side] of [
        [0, -1],
        [1, 1],
      ] as const) {
        const [x, y] = where(side, step / steps);
        send(3, SLOT, finger);
        if (step === 0) send(3, ID, finger + 1);
        send(3, X, (0.5 + x) * most);
        // The Pixel's screen is 1080 wide and 1920 tall.
        send(3, Y, (0.5 + (y * 1080) / 1920) * most);
        if (step === 0) send(3, PRESSURE, 0x400);
      }
      if (step === 0) send(1, 0x14a, 1);
      send(0, 0, 0);
    }
    for (const finger of [0, 1]) {
      send(3, SLOT, finger);
      send(3, PRESSURE, 0);
      send(3, ID, -1);
    }
    send(1, 0x14a, 0);
    send(0, 0, 0);
    lines.push("sleep 1.5");
  };
  move((side, part) => [side * (0.12 + 0.15 * part), 0]);
  move((side, part) => {
    const angle = (part * Math.PI) / 3;
    return [side * 0.25 * Math.cos(angle), side * 0.25 * Math.sin(angle)];
  });
  move((side, part) => [side * 0.15, 0.25 - 0.5 * part]);
  // The map takes a spread slower than 0.6 points a millisecond for a drag. Each step takes this script
  // about 80 milliseconds, so this one has three big ones.
  move((side, part) => [side * (0.08 + 0.34 * part), 0], 3);
  return `${lines.join("\n")}\n`;
}

export const phones = {
  iphone(device: string, app: string): Phone {
    const simctl = (command: string, ...words: string[]) =>
      run("xcrun", "simctl", command, device, ...words);
    return {
      commitInApp: () => commitOf(readFileSync(join(app, "EXConstants.bundle/app.config"), "utf8")),
      setReduceMotion: (isOn) => {
        const setting = ["com.apple.Accessibility", "ReduceMotionEnabled", "-bool", String(isOn)];
        simctl("spawn", "defaults", "write", ...setting);
      },
      installFresh: () => {
        simctl("uninstall", appId);
        // An iPhone keeps an app's secure store when the app is taken off.
        simctl("keychain", "reset");
        simctl("install", app);
      },
      openApp: () => {
        simctl("launch", appId);
      },
      closeApp: () => {
        simctl("terminate", appId);
      },
      // The simulator shares the Mac's network and has no airplane mode. The relay cuts the signal.
      setNetwork: () => undefined,
      setLook: (look) => {
        simctl("ui", "appearance", look);
      },
      screenshot: (file) => {
        simctl("io", "screenshot", file);
      },
      film: async (file) => {
        const words = ["simctl", "io", device, "recordVideo", "--codec=h264", "--force", file];
        const filming = spawn("xcrun", words, { stdio: ["ignore", "ignore", "pipe"] });
        const ended = once(filming, "close");
        // It says "Recording started" once the first picture is in.
        await Promise.race([once(filming.stderr, "data"), ended]);
        return async () => {
          filming.kill("SIGINT");
          await ended;
        };
      },
      twoFingers: (proof) => {
        const folder = join(proof, "two-fingers");
        mkdirSync(folder, { recursive: true });
        run("ruby", fileURLToPath(new URL("map/two-fingers/project.rb", import.meta.url)), folder);
        const project = ["-project", join(folder, "TwoFingers.xcodeproj"), "-scheme", "TwoFingers"];
        const where = ["-destination", `id=${device}`, "-derivedDataPath", join(folder, "built")];
        execFileSync("xcodebuild", ["test", "-quiet", ...project, ...where], {
          env: { ...process.env, TEST_RUNNER_APP_ID: appId },
          stdio: "inherit",
          timeout: 400_000,
        });
      },
      frameReport: () => "",
      // 62 of the iPhone 17's 874 points.
      statusBar: 0.075,
      smallPicture: (file) => {
        const small = `${file}.jpg`;
        const jpeg = ["-s", "format", "jpeg", "-s", "formatOptions", "40"];
        run("sips", ...jpeg, "--resampleHeightWidthMax", "600", file, "--out", small);
        return readFileSync(small);
      },
      isOn: () => run("xcrun", "simctl", "list", "devices", "booted").includes(device),
      log: () => "",
      whyAppStopped: () => {
        const folder = join(homedir(), "Library/Logs/DiagnosticReports");
        const reports = globSync("*.ips", { cwd: folder })
          .map((name) => readFileSync(join(folder, name), "utf8"))
          .filter((report) => report.includes(appId));
        const about = `eventMessage CONTAINS "${appId}" AND messageType != debug`;
        const words = ["--last", "5m", "--style", "compact", "--predicate", about];
        const lines = simctl("spawn", "log", "show", ...words)
          .toString()
          .split("\n");
        // A crash report starts with what went wrong, and is far too long to print in full.
        return [...reports.map((report) => report.slice(0, 6000)), ...lines.slice(-100)].join("\n");
      },
    };
  },

  android(device: string, app: string): Phone {
    const adb = (...words: string[]) => run("adb", "-s", device, ...words);
    return {
      commitInApp: () => commitOf(run("unzip", "-p", app, "assets/app.config").toString()),
      setReduceMotion: (isOn) => {
        for (const kind of ["window", "transition", "animator"]) {
          const name = kind === "animator" ? "animator_duration_scale" : `${kind}_animation_scale`;
          adb("shell", "settings", "put", "global", name, isOn ? "0" : "1");
        }
      },
      installFresh: () => {
        const isInstalled = adb("shell", "pm", "list", "packages", appId).toString().trim() !== "";
        if (isInstalled) adb("uninstall", appId);
        adb("install", app);
        // Makes "localhost" on the phone mean this machine.
        adb("reverse", `tcp:${String(relayPort)}`, `tcp:${String(relayPort)}`);
      },
      openApp: () => {
        adb("shell", "monkey", "-p", appId, "-c", "android.intent.category.LAUNCHER", "1");
      },
      closeApp: () => {
        adb("shell", "am", "force-stop", appId);
      },
      setNetwork: (isOn) => {
        adb("shell", "cmd", "connectivity", "airplane-mode", isOn ? "disable" : "enable");
      },
      setLook: (look) => {
        adb("shell", "cmd", "uimode", "night", look === "dark" ? "yes" : "no");
      },
      screenshot: (file) => {
        writeFileSync(file, adb("exec-out", "screencap", "-p"));
      },
      film: async (file) => {
        const onPhone = "/sdcard/film.mp4";
        const words = ["shell", "screenrecord", "--bit-rate", "20000000", onPhone];
        const filming = spawn("adb", ["-s", device, ...words], { stdio: "ignore" });
        const ended = once(filming, "close");
        await pause(2000);
        return async () => {
          adb("shell", "pkill", "-INT", "screenrecord");
          await ended;
          adb("pull", onPhone, file);
        };
      },
      twoFingers: (proof) => {
        const file = join(proof, "two-fingers.sh");
        writeFileSync(file, twoFingersOnAndroid(adb("shell", "getevent", "-pl").toString()));
        adb("push", file, "/data/local/tmp/two-fingers.sh");
        adb("shell", "su", "0", "sh", "/data/local/tmp/two-fingers.sh");
      },
      frameReport: () => {
        const report = adb("shell", "dumpsys", "gfxinfo", appId).toString();
        adb("shell", "dumpsys", "gfxinfo", appId, "reset");
        return report;
      },
      // 63 of the Pixel's 1920 pixels.
      statusBar: 0.04,
      smallPicture: () => undefined,
      isOn: () => run("adb", "devices").includes(`${device}\tdevice`),
      log: () => adb("logcat", "-d").toString(),
      whyAppStopped: () => {
        const stops = adb("shell", "dumpsys", "activity", "exit-info", appId).toString();
        const tags = /\b(AndroidRuntime|DEBUG|ReactNativeJS|WM-\w+|lowmemorykiller|lmkd)\b/;
        const lines = adb("logcat", "-d").toString().split("\n");
        const about = lines.filter((line) => tags.test(line) || line.includes(appId));
        return `${stops}\n${about.slice(-200).join("\n")}`;
      },
    };
  },
} as const;
