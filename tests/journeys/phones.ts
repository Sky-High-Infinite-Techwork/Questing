// What a run can do to each simulated phone. The rest of the run is the same for both.
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { globSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { type FirstStart, watchFirstStart } from "./first-start.ts";
import { saveOutput } from "./save-output.ts";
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
  /** Puts the people in a .vcf file in the phone's own contacts, where the app has a button to pick one. */
  readonly addContacts: (file: string) => void;
  /** Every file and folder the app has saved, by its path. Undefined where the phone won't show them. */
  readonly savedByApp: () => string[] | undefined;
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
  return execFileSync(program, words, { maxBuffer: 100_000_000, timeout: 180_000 });
}

function commitOf(config: string): string | undefined {
  const { extra } = JSON.parse(config) as { extra?: { commit?: string } };
  return extra?.commit;
}

/**
 * The touches as a list of commands for the phone. Maestro has one finger only. Each `printf` puts both fingers
 * in place with one write, so how far apart the touches are in time hardly depends on how busy the machine is.
 */
export function twoFingersOnAndroid(devices: string): string {
  const parts = devices.split(/^add device \d+: /m);
  // The first one belongs to the phone's own screen. The others are for screens that aren't there.
  const touch = parts.find((part) => /name:\s+"virtio_input_multi_touch_1"/.test(part)) ?? "";
  const [device] = /^\S+/.exec(touch) ?? [];
  const most = Number(/ABS_MT_POSITION_X.*?max (\d+)/.exec(touch)?.[1]);
  if (!device || !most) throw new Error(`The phone's touch screen isn't in this list:\n${devices}`);
  const lines: string[] = [];
  let events: Buffer[] = [];
  /** Linux's own `input_event`: 16 bytes for the time, which the phone fills in, then these three. */
  const add = (type: number, code: number, value: number) => {
    const event = Buffer.alloc(24);
    event.writeUInt16LE(type, 16);
    event.writeUInt16LE(code, 18);
    event.writeInt32LE(Math.round(value), 20);
    events.push(event);
  };
  const send = (waitAfter: number) => {
    add(0, 0, 0);
    const bytes = [...Buffer.concat(events)].map(
      (byte) => `\\${byte.toString(8).padStart(3, "0")}`,
    );
    lines.push(`printf '${bytes.join("")}' > ${device}`, `sleep ${String(waitAfter)}`);
    events = [];
  };
  const [SLOT, X, Y, ID, PRESSURE] = [0x2f, 0x35, 0x36, 0x39, 0x3a];
  /** `where` gives finger 0 or 1 its place at each part, as shares of the screen's width from the middle. */
  const move = (
    where: (side: -1 | 1, part: number) => readonly [number, number],
    shares = [0, 1, 2, 3, 4, 5, 6].map((step) => step / 6),
  ) => {
    for (const [step, part] of shares.entries()) {
      for (const [finger, side] of [
        [0, -1],
        [1, 1],
      ] as const) {
        const [x, y] = where(side, part);
        add(3, SLOT, finger);
        if (step === 0) add(3, ID, finger + 1);
        add(3, X, (0.5 + x) * most);
        // The Pixel's screen is 1080 wide and 1920 tall.
        add(3, Y, (0.5 + (y * 1080) / 1920) * most);
        if (step === 0) add(3, PRESSURE, 0x400);
      }
      if (step === 0) add(1, 0x14a, 1);
      send(0.1);
    }
    for (const finger of [0, 1]) {
      add(3, SLOT, finger);
      add(3, PRESSURE, 0);
      add(3, ID, -1);
    }
    add(1, 0x14a, 0);
    send(1.5);
  };
  // The map zooms only after one step faster than 0.6 points a millisecond, and not on the first move it sees.
  // So the third place is a jump of about 150 points, and the slower steps after it are what zooms.
  move((side, part) => [side * (0.08 + 0.34 * part), 0], [0, 0.03, 0.56, 0.67, 0.78, 0.89, 1]);
  move((side, part) => {
    const angle = (part * Math.PI) / 3;
    return [side * 0.25 * Math.cos(angle), side * 0.25 * Math.sin(angle)];
  });
  move((side, part) => [side * 0.15, 0.25 - 0.5 * part]);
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
      addContacts: (file) => {
        simctl("addmedia", file);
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
        run(
          "ruby",
          fileURLToPath(new URL("map-and-search/two-fingers/project.rb", import.meta.url)),
          folder,
        );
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
      savedByApp: () => undefined,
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
        // This screen says it is also for a pen, so after a real touch the keyboard covers the next box that is
        // typed in with a lesson on writing by hand. Maestro's taps don't come from the screen.
        adb("shell", "settings", "put", "secure", "stylus_handwriting_enabled", "0");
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
        // Maestro only says that its helper didn't answer. The helper itself says why.
        const helper = lines.filter((line) =>
          /\bTestRunner: (failed: |Caused by: |\S+(Exception|Error)\b)/.test(line),
        );
        return [stops, ...about.slice(-200), "Maestro's helper:", ...helper.slice(-20)].join("\n");
      },
    };
  },
} as const;
