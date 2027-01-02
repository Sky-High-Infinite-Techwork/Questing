// The steps a phone journey is made of. A journey file exports `journey`, and the same file runs on
// both phones.
import { existsSync, globSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { type FirstStart, firstStartFile } from "./first-start.ts";
import { hideCodes, hideCodesIn } from "./hide-codes.ts";
import { iosTookEveryBox, keyboardStory } from "./keyboard-log.ts";
import { listenForLeftBoxes } from "./left-boxes.ts";
import type { Maestro } from "./maestro.ts";
import { appId, isListed, type Phone, type Spot } from "./phones.ts";
import { differsBelow, type Pixels, readPng } from "./pixels.ts";
import type { Relay } from "./relay.ts";
import { codesIn } from "./texts.ts";
import type { World } from "./world.ts";

const flows = fileURLToPath(new URL("../../.maestro/", import.meta.url));

export interface PhoneTools {
  readonly world: World;
  readonly relay: Relay;
  /** The commit written inside the built app file. */
  readonly commitInApp: string | undefined;
  readonly openApp: () => void;
  readonly closeApp: () => void;
  /** Puts the app on again with nothing saved, like on a new phone. */
  readonly installFresh: () => void;
  /**
   * Runs one file of taps from .maestro/ on the open app, like "smoke/tabs.yaml".
   * The file reads each value by its name, like ${CODE}. A sign-in code never shows in the run's log
   * or its proof. Taps that were given one keep no pictures.
   */
  readonly taps: (file: string, values?: Readonly<Record<string, string>>) => Promise<void>;
  readonly cutSignal: () => Promise<void>;
  readonly bringSignalBack: () => Promise<void>;
  /** Puts the people in a .vcf file in the iPhone's own contacts. Android types them instead. */
  readonly addContacts: (file: string) => void;
  /**
   * Puts the phone at this spot, and lets the app read it without asking. Call it before `openApp`, and
   * again after `installFresh`, which takes the permission away.
   */
  readonly standAt: (spot: Spot) => void;
  /** Every file and folder the app has saved, by its path. Undefined on Android, which won't show them. */
  readonly savedByApp: () => string[] | undefined;
  /** Turns the phone's Reduce Motion on or off, for the next time the app opens. It starts on. */
  readonly setReduceMotion: (isOn: boolean) => void;
  /** Makes every word on the phone about a third larger, or normal again. Call it while the app is closed. */
  readonly setLargeText: (isOn: boolean) => void;
  /**
   * Takes three pictures, two seconds apart, and says which pairs differ. A screen that moves gives
   * [true, true]. The phone's own clock and signal at the top don't count. Home sets its sun and moon
   * to the time once a minute, even with Reduce Motion on, and that can change one pair at most.
   */
  readonly watchForMovement: (name: string) => Promise<[boolean, boolean]>;
  /** Saves a picture of the screen in light and in dark. */
  readonly pictures: (name: string) => Promise<void>;
}

export type PhoneJourney = (tools: PhoneTools) => Promise<void>;

interface Setup {
  readonly maestro: Maestro;
  readonly phone: Phone;
  readonly world: World;
  readonly relay: Relay;
  /** Where the pictures and reports go. */
  readonly proof: string;
}

/** What the phone itself logged during the taps. Only the simulated iPhone has this log. */
function phoneLog(folder: string): string | undefined {
  const file = join(folder, "device-simulator.log");
  return existsSync(file) ? readFileSync(file, "utf8") : undefined;
}

/** Puts the end of Maestro's logs in the run's log, so nobody has to download anything to see them. */
function printLogs(folder: string): void {
  const firstStart = join(folder, firstStartFile);
  if (existsSync(firstStart)) {
    try {
      const seen = readFileSync(firstStart, "utf8");
      console.error(`--- the phone during Maestro's first start\n${seen}`);
    } catch {
      // Only a help for reading the log. The taps' own error matters more.
      console.error("The recording of the first start can't be read.");
    }
  }
  for (const file of globSync("**/{answer.json,*.log}", { cwd: folder })) {
    const lines = readFileSync(join(folder, file), "utf8").trimEnd().split("\n");
    console.error(`--- the end of ${file}\n${lines.slice(-60).join("\n")}`);
  }
}

/**
 * Every word on the screen that Maestro writes down when taps fail. It leaves out bare numbers,
 * because the code step shows one digit in each box, and a half-typed code isn't a code to hide.
 */
function wordsIn(part: unknown): string[] {
  if (typeof part !== "object" || part === null) return [];
  return Object.entries(part).flatMap(([name, value]: [string, unknown]) => {
    if (typeof value !== "string") return wordsIn(value);
    const isShown = ["txt", "a11y"].includes(name);
    return isShown && !/^[\d\s]*$/.test(value) ? [value] : [];
  });
}

function wordsOnScreen(folder: string): string[] {
  try {
    const { elements } = JSON.parse(readFileSync(join(folder, "screen.json"), "utf8")) as {
      elements?: unknown;
    };
    if (elements === undefined) throw new Error("It has no part that lists the screen.");
    return [...new Set(wordsIn(elements))];
  } catch {
    return ["Maestro's copy of the screen can't be read."];
  }
}

/** Says what the screen showed and what the app asked for, so a failed run can be understood from its log. */
function printWhatHappened(folder: string, asked: Relay["seen"], phone: Phone): void {
  const print = (title: string, lines: string[]) => {
    console.error(`--- ${title}\n${lines.length > 0 ? lines.join("\n") : "nothing"}`);
  };
  print("on the screen", wordsOnScreen(folder));
  print(
    "what the app asked during these taps",
    asked.map(({ method, path, cameAt, ended }) => `${method} ${path} at ${cameAt}, ${ended}`),
  );
  // Only the simulated iPhone's log says what its keyboard did.
  const log = phoneLog(folder);
  if (log !== undefined) print("what the keyboard did", keyboardStory(log));
  // A picture shows what the words can't, like a step that is there but can't be seen.
  const picture = globSync("**/*.png", { cwd: folder }).sort().at(-1);
  if (picture === undefined) return;
  try {
    const small = phone.smallPicture(join(folder, picture))?.toString("base64");
    if (small) print("the screen as a JPEG, in base64", small.match(/.{1,2000}/g) ?? []);
  } catch {
    // Only a help for reading the log. The taps' own error matters more.
    console.error("The picture of the screen couldn't be made smaller.");
  }
}

export function phoneTools({ maestro, phone, world, relay, proof }: Setup): PhoneTools {
  let count = 0;
  maestro.hideCodesFrom(() => {
    const codes = codesIn(world.textsFile);
    if (codes.some((code) => typeof code !== "string" || !code.trim()))
      throw new Error("Invalid sign-in code record.");
    return codes;
  });
  const taps: PhoneTools["taps"] = async (file, values = {}) => {
    count += 1;
    const out = join(proof, `${String(count)}-${file.replaceAll("/", "-")}`);
    mkdirSync(out, { recursive: true });
    const askedBefore = relay.seen.length;
    const { codes } = maestro;
    const hide = (words: string) => hideCodes(words, codes());
    const wasGivenCode = () => Object.values(values).some((value) => codes().includes(value));
    const save = (name: string, words: string) => {
      writeFileSync(join(out, name), hide(words));
    };
    const saveLogs = () => {
      maestro.saveLogs(out);
      hideCodesIn(out, codes());
    };
    const start = async () => {
      const { url, leftAt, stop } = await listenForLeftBoxes();
      let stopLog: (() => Promise<void>) | undefined;
      let watching: FirstStart | undefined;
      /** The recording can hold a code too, so codes are hidden after it. If it breaks, they still are. */
      const finish = async (isGood: boolean) => {
        await stopLog?.();
        try {
          if (watching === undefined) return;
          const report = await watching.stop();
          if (maestro.canPublish) console.info(hide(report));
          if (!isGood) await watching.addPhoneLog();
        } catch (error) {
          if (maestro.canPublish)
            console.error(hide(`The recording of the first start broke: ${String(error)}`));
        } finally {
          saveLogs();
        }
      };
      let ending;
      try {
        stopLog = phone.saveLog?.(join(out, "device-simulator.log"));
        const logs = maestro.logsOfFirstStart();
        if (logs !== undefined) watching = phone.watchFirstStart?.(out, logs);
        const given = { ...values, APP_ID: appId, BOX_LEFT: url };
        ending = await maestro.run(join(flows, file), given);
      } catch (cause) {
        // Maestro can't start, stopped by itself or took too long.
        try {
          await finish(false);
          if (maestro.canPublish) printLogs(out);
        } catch {
          console.error("Maestro's logs couldn't be saved or read.");
        }
        throw new Error(`Maestro couldn't start or finish .maestro/${file}.`, { cause });
      } finally {
        stop();
      }
      try {
        try {
          save("answer.json", ending.answer);
        } finally {
          await finish(ending.isGood);
        }
      } catch (cause) {
        if (ending.isGood) throw cause;
        throw new Error(`The taps in .maestro/${file} failed. ${hide(ending.reason)}`, { cause });
      }
      return { ...ending, leftAt };
    };
    let ending = await start();
    // Only when no tap was tried, so starting again can't hide a tap that failed. Taps that found a box left
    // were tried, whatever Maestro says.
    if (ending.neverStarted && ending.leftAt.length === 0 && isListed(phone)) {
      console.error(
        "::warning::Maestro didn't find the phone, which is on. Starting it once more.",
      );
      await pause(2000);
      ending = await start();
    }
    const stopJourney = async (problem: string) => {
      if (!maestro.canPublish) throw new Error(problem);
      try {
        // First, so it shows the screen as it was when the taps stopped.
        if (!wasGivenCode()) phone.screenshot(join(out, "screen.png"));
      } catch {
        console.error("The phone gave no picture of the screen.");
      }
      try {
        save("screen.json", (await maestro.look().catch(() => undefined)) ?? "");
        printLogs(out);
        printWhatHappened(out, relay.seen.slice(askedBefore), phone);
      } catch (cause) {
        throw new Error(problem, { cause });
      }
      throw new Error(problem);
    };
    if (!ending.isGood)
      await stopJourney(`The taps in .maestro/${file} failed. ${hide(ending.reason)}`);
    if (ending.leftAt.length === 0) return;
    const log = phoneLog(out) ?? "";
    if (!iosTookEveryBox(log, ending.leftAt))
      await stopJourney(
        `A box in .maestro/${file} was left before the taps left it, and the phone's log doesn't say iOS did it. So look for a fault in the app.`,
      );
    if (maestro.canPublish)
      console.error(
        `::warning::iOS took the keyboard away, because the app was busy for too long (issue 573). Every number was kept.\n${keyboardStory(log).join("\n")}`,
      );
  };
  return {
    world,
    relay,
    commitInApp: phone.commitInApp(),
    taps,
    openApp: phone.openApp,
    closeApp: phone.closeApp,
    installFresh: phone.installFresh,
    addContacts: phone.addContacts,
    standAt: phone.standAt,
    savedByApp: phone.savedByApp,
    setReduceMotion: phone.setReduceMotion,
    setLargeText: phone.setLargeText,
    watchForMovement: async (name) => {
      const files = [1, 2, 3].map((number) => join(proof, `${name}-${String(number)}.png`));
      for (const file of files) {
        phone.screenshot(file);
        await pause(2000);
      }
      const [first, second, third] = files.map((file) => readPng(readFileSync(file))) as [
        Pixels,
        Pixels,
        Pixels,
      ];
      return [
        differsBelow(phone.statusBar, first, second),
        differsBelow(phone.statusBar, second, third),
      ];
    },
    cutSignal: async () => {
      await relay.close();
      phone.setNetwork(false);
    },
    bringSignalBack: async () => {
      phone.setNetwork(true);
      await relay.open();
    },
    pictures: async (name) => {
      for (const look of ["light", "dark"] as const) {
        phone.setLook(look);
        await pause(3000);
        phone.screenshot(join(proof, `${name}-${look}.png`));
      }
      phone.setLook("light");
    },
  };
}
