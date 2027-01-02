// What a run can do to each simulated phone. The rest of the run is the same for both.
import { execFileSync } from "node:child_process";
import { globSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { type FirstStart, watchFirstStart } from "./first-start.ts";
import { saveOutput } from "./save-output.ts";
import { relayPort } from "./relay.ts";

/** The test app's id on both phones, from app/app.config.ts. */
export const appId = "com.skyhighinfinitetechwork.questing.test";

/** A place on the map, in degrees. */
export interface Spot {
  readonly latitude: number;
  readonly longitude: number;
}

export interface Phone {
  /** The commit written inside the built app file. */
  readonly commitInApp: () => string | undefined;
  /**
   * Turns the phone's Reduce Motion on or off. The app reads it when it opens. The taps wait for the
   * screen to stop moving, and Home's sky never does, so with it off every tap takes about 20 seconds.
   */
  readonly setReduceMotion: (isOn: boolean) => void;
  /** Makes every word on the phone about a third larger, or normal again. Call it while the app is closed. */
  readonly setLargeText: (isOn: boolean) => void;
  /** Puts the app on with nothing saved from before. */
  readonly installFresh: () => void;
  /** Opens the app the way a tap on its icon does. */
  readonly openApp: () => void;
  /** Closes the app fully, not just out of sight. */
  readonly closeApp: () => void;
  /** Turns the phone's own network off or on, where a simulated phone can do that. */
  readonly setNetwork: (isOn: boolean) => void;
  /** Puts the people in a .vcf file in the phone's own contacts, where the app has a button to pick one. */
  readonly addContacts: (file: string) => void;
  /** Puts the phone at this spot, and lets the app read it. Call it while the app is closed. */
  readonly standAt: (spot: Spot) => void;
  /** Every file and folder the app has saved, by its path. Undefined where the phone won't show them. */
  readonly savedByApp: () => string[] | undefined;
  readonly setLook: (look: "light" | "dark") => void;
  readonly screenshot: (file: string) => void;
  /**
   * The top share of the screen where the phone draws its own clock and signal, with a little room.
   * It fits the phones in phone-journeys.yml, so check it again when one of those changes.
   */
  readonly statusBar: number;
  /** A picture made small enough to print in the run's log. Undefined where the machine can't. */
  readonly smallPicture: (file: string) => Buffer | undefined;
  /** False when the phone isn't listed as ready to use. It may be off or offline, and this can't say which, or why. */
  readonly isOn: () => boolean;
  /** What the phone itself logged. Empty where `saveLog` saves it during each file of taps. */
  readonly log: () => string;
  /**
   * Saves what the phone logs from now on to this file, until what it gives back is called. Only the iPhone
   * needs it, because its log is far too long to ask for afterwards. It never changes how the taps end.
   */
  readonly saveLog?: (file: string) => () => Promise<void>;
  /** What the phone says about the app stopping by itself. It never holds more than made-up people. */
  readonly whyAppStopped: () => string;
  /**
   * Taps in .maestro/ to run once, before the first journey. Maestro's first start wakes the iPhone's whole
   * home screen, with its widgets and wallpapers. For about 4 minutes that takes the Mac's processors and
   * memory, and our server's memory is put aside. One log in then took more than 20 seconds (issue 614).
   */
  readonly firstTaps?: string;
  /** Writes down what the phone does while Maestro starts on it for the first time. Only the iPhone needs it. */
  readonly watchFirstStart?: (folder: string, logs: string) => FirstStart;
}

/** `isOn`, for when something already failed. Undefined when the list of phones can't be read. */
export function isListed(phone: Pick<Phone, "isOn">): boolean | undefined {
  try {
    return phone.isOn();
  } catch {
    // Thrown on, this would take the place of the error that is being looked into.
    return undefined;
  }
}

/** The first words about a journey that failed. They say only what was seen, never a guess at the cause. */
export function failedLine(phone: Pick<Phone, "isOn">, kind: string, file: string, error: unknown) {
  const listed = isListed(phone);
  if (listed === false)
    return `::error::The simulated ${kind} wasn't listed as ready when ${file} failed. That doesn't say why. See "Fix the cause, not the symptom" in START-HERE.md.`;
  const failed = `::error::${file} failed on ${kind}. ${error instanceof Error ? error.message : ""}`;
  return listed
    ? failed
    : `${failed}\nThe list of simulated phones couldn't be read either, so this can't say if the ${kind} was ready.`;
}

/** Runs one command. The first word is the program. */
function run(...[program = "", ...words]: string[]): Buffer {
  // Node otherwise copies stderr straight into the public log, before we can hide codes.
  try {
    return execFileSync(program, words, {
      stdio: "pipe",
      maxBuffer: 100_000_000,
      timeout: 180_000,
      killSignal: "SIGKILL",
    });
  } catch (error) {
    // Keep the message for redaction. Inspecting the original also prints the raw buffers in hex.
    throw new Error(error instanceof Error ? error.message : `${program} failed.`);
  }
}

function commitOf(config: string): string | undefined {
  const { extra } = JSON.parse(config) as { extra?: { commit?: string } };
  return extra?.commit;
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
      setLargeText: (isOn) => {
        simctl("ui", "content_size", isOn ? "extra-extra-extra-large" : "large");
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
      addContacts: (file) => {
        simctl("addmedia", file);
      },
      standAt: ({ latitude, longitude }) => {
        simctl("privacy", "grant", "location", appId);
        simctl("location", "set", `${String(latitude)},${String(longitude)}`);
      },
      savedByApp: () => {
        const folder = simctl("get_app_container", appId, "data").toString().trim();
        return readdirSync(folder, { recursive: true, encoding: "utf8" });
      },
      setLook: (look) => {
        simctl("ui", "appearance", look);
      },
      screenshot: (file) => {
        simctl("io", "screenshot", file);
      },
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
      // The same words Maestro starts it with when it saves this log itself. `maestro mcp` doesn't.
      saveLog: (file) =>
        saveOutput(file, "xcrun", "simctl", "spawn", device, "log", "stream", "--style", "syslog"),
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
      firstTaps: "iphone-first-start.yaml",
      watchFirstStart: (folder, logs) => watchFirstStart(device, folder, logs),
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
      setLargeText: (isOn) => {
        adb("shell", "settings", "put", "system", "font_scale", isOn ? "1.3" : "1.0");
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
      // The app has no such button on Android yet, so there a person types.
      addContacts: () => undefined,
      standAt: ({ latitude, longitude }) => {
        for (const kind of ["COARSE", "FINE"])
          adb("shell", "pm", "grant", appId, `android.permission.ACCESS_${kind}_LOCATION`);
        // The emulator wants the longitude first.
        adb("emu", "geo", "fix", String(longitude), String(latitude));
      },
      savedByApp: () => undefined,
      setLook: (look) => {
        adb("shell", "cmd", "uimode", "night", look === "dark" ? "yes" : "no");
      },
      screenshot: (file) => {
        writeFileSync(file, adb("exec-out", "screencap", "-p"));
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
        // Maestro only says that its helper didn't answer. The helper itself says why.
        const helper = lines.filter((line) =>
          /\bTestRunner: (failed: |Caused by: |\S+(Exception|Error)\b)/.test(line),
        );
        return [stops, ...about.slice(-200), "Maestro's helper:", ...helper.slice(-20)].join("\n");
      },
    };
  },
} as const;
