// The steps a phone journey is made of. A journey file exports `journey`, and the same file runs on
// both phones.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, globSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { firstStartFile } from "./first-start.ts";
import { hideCodes, hideCodesIn } from "./hide-codes.ts";
import { iosTookEveryBox, keyboardStory } from "./keyboard-log.ts";
import { listenForLeftBoxes } from "./left-boxes.ts";
import { appId, type Phone } from "./phones.ts";
import { differsBelow, type Pixels, readPng } from "./pixels.ts";
import type { Relay } from "./relay.ts";
import { codesIn } from "./texts.ts";
import type { World } from "./world.ts";

const flows = fileURLToPath(new URL("../../.maestro/", import.meta.url));

/** Maestro puts its helper on the phone the first time. Doing that again takes minutes on the iPhone. */
let hasHelper = process.env.HAS_HELPER === "1";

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
   * Starting Maestro takes a while, so a few longer files beat many short ones.
   * The file reads each value by its name, like ${CODE}. A sign-in code never shows in the run's log
   * or its proof. Taps that were given one keep no pictures.
   */
  readonly taps: (file: string, values?: Readonly<Record<string, string>>) => Promise<void>;
  readonly cutSignal: () => Promise<void>;
  readonly bringSignalBack: () => Promise<void>;
  /** Puts the people in a .vcf file in the iPhone's own contacts. Android types them instead. */
  readonly addContacts: (file: string) => void;
  /** Every file and folder the app has saved, by its path. Undefined on Android, which won't show them. */
  readonly savedByApp: () => string[] | undefined;
  /** Turns the phone's Reduce Motion on or off, for the next time the app opens. It starts on. */
  readonly setReduceMotion: (isOn: boolean) => void;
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
  readonly device: string;
  readonly phone: Phone;
  readonly world: World;
  readonly relay: Relay;
  /** Where the pictures and reports go. */
  readonly proof: string;
}

/** What Maestro says, before its first tap, when it doesn't find the phone. */
const notConnected = /^.*was requested, but it is not connected.*$/m;

/** Maestro's own words for what went wrong, like: App crashed (SIGABRT). */
function reasonIn(report: string, said: string): string {
  if (!existsSync(report)) {
    // It never got to the taps. Its last line says why, or the one above a list of its own code.
    const [words = ""] = said.split("The stack trace was:");
    return (
      (notConnected.exec(said)?.[0] ?? words).trim().split("\n").at(-1) || "Maestro gave no reason."
    );
  }
  const [, reason] = /<failure[^>]*>([^<]*)</.exec(readFileSync(report, "utf8")) ?? [];
  return reason ?? "Maestro gave no reason.";
}

/** Only the simulated iPhone has this log. */
const phoneLogs = (folder: string) =>
  globSync("**/device-simulator.log", { cwd: folder }).map((file) =>
    readFileSync(join(folder, file), "utf8"),
  );

/** Puts the end of Maestro's logs in the run's log, so nobody has to download anything to see them. */
function printLogs(folder: string): void {
  const firstStart = join(folder, firstStartFile);
  if (existsSync(firstStart)) {
    try {
      const seen = readFileSync(firstStart, "utf8");
      console.error(`--- the phone during Maestro's first start\n${seen}`);
    } catch (error) {
      // Only a help for reading the log. The taps' own error matters more.
      console.error(`The recording of the first start can't be read: ${String(error)}`);
    }
  }
  for (const file of globSync("**/{report.xml,*.log}", { cwd: folder })) {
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
    const isShown = ["text", "accessibilityText"].includes(name);
    return isShown && !/^[\d\s]*$/.test(value) ? [value] : [];
  });
}

/** Maestro saves the screen as step-<number>-<command>.json. The last one is where the taps stopped. */
function wordsOnScreen(folder: string): string[] {
  const numberOf = (file: string) => Number(/step-(\d+)[^/]*$/.exec(file)?.[1]);
  const last = globSync("**/screen-hierarchy/step-*.json", { cwd: folder })
    .sort((one, other) => numberOf(one) - numberOf(other))
    .at(-1);
  if (last === undefined) return ["Maestro didn't save the screen."];
  try {
    return [...new Set(wordsIn(JSON.parse(readFileSync(join(folder, last), "utf8"))))];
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
  // A picture shows what the words can't, like a step that is there but can't be seen.
  // Only the simulated iPhone's log says what its keyboard did.
  const logs = phoneLogs(folder);
  if (logs.length > 0) print("what the keyboard did", logs.flatMap(keyboardStory));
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

/** Runs Maestro once. Its words go to the run's log as they come, and come back at the end. */
async function runMaestro(
  words: string[],
  hide: (line: string) => string,
): Promise<{ status: number | null; said: string }> {
  // The relay is in this program, so waiting must not stop it from answering the app.
  const maestro = spawn("maestro", words, {
    stdio: ["inherit", "pipe", "pipe"],
    // This timer never keeps the run alive, unlike the "timeout" setting when Maestro can't start.
    signal: AbortSignal.timeout(600_000),
  });
  let said = "";
  for (const [from, to] of [
    [maestro.stdout, process.stdout],
    [maestro.stderr, process.stderr],
  ] as const) {
    // Whole lines, because a code could arrive in two pieces.
    createInterface(from).on("line", (line) => {
      const shown = `${hide(line)}\n`;
      said += shown;
      to.write(shown);
    });
  }
  const [status] = (await once(maestro, "close")) as [number | null];
  return { status, said };
}

export function phoneTools({ device, phone, world, relay, proof }: Setup): PhoneTools {
  let count = 0;
  const taps: PhoneTools["taps"] = async (file, values = {}) => {
    count += 1;
    const out = join(proof, `${String(count)}-${file.replaceAll("/", "-")}`);
    const report = join(out, "report.xml");
    mkdirSync(out, { recursive: true });
    const askedBefore = relay.seen.length;
    const words = (boxLeft: string) => [
      ...["--device", device, "test"],
      ...(phone.helperPort === undefined ? [] : ["--driver-host-port", String(phone.helperPort)]),
      ...Object.entries({ ...values, APP_ID: appId, BOX_LEFT: boxLeft }).flatMap(
        ([name, value]) => ["-e", `${name}=${value}`],
      ),
      ...(hasHelper ? ["--no-reinstall-driver"] : []),
      ...["--format", "junit", "--output", report, "--test-output-dir", out],
      join(flows, file),
    ];
    const codes = () => codesIn(world.textsFile);
    const hideOwnCodes = () => {
      hideCodesIn(out, codes());
      if (!Object.values(values).some((value) => codes().includes(value))) return;
      for (const picture of globSync("**/*.{png,jpg,mp4}", { cwd: out }))
        rmSync(join(out, picture));
    };
    const start = async () => {
      const { url, leftAt, stop } = await listenForLeftBoxes();
      const watching = hasHelper ? undefined : phone.watchFirstStart?.(out);
      /** The recording can hold a code too, so codes are hidden after it. If it breaks, they still are. */
      const finish = async (isGood: boolean) => {
        try {
          if (watching === undefined) return;
          console.info(await watching.stop());
          if (!isGood) await watching.addPhoneLog();
        } catch (error) {
          console.error(`The recording of the first start broke: ${String(error)}`);
        } finally {
          hideOwnCodes();
        }
      };
      // Ends at once with an error when Maestro can't start or takes too long.
      const ending = await runMaestro(words(url), (line) => hideCodes(line, codes()))
        .finally(stop)
        .catch(async (cause: unknown) => {
          await finish(false);
          printLogs(out);
          throw new Error(`Maestro couldn't start or finish .maestro/${file}.`, { cause });
        });
      await finish(ending.status === 0);
      return { ...ending, leftAt };
    };
    let { status, said, leftAt } = await start();
    // A report means the taps had started. They never run twice, because that could hide a tap that failed.
    if (status !== 0 && !existsSync(report) && notConnected.test(said) && phone.isOn()) {
      console.error(
        "::warning::Maestro didn't find the phone, which is on. Starting it once more.",
      );
      await pause(2000);
      ({ status, said, leftAt } = await start());
    }
    hasHelper = true;
    if (status !== 0) {
      printLogs(out);
      printWhatHappened(out, relay.seen.slice(askedBefore), phone);
      throw new Error(`The taps in .maestro/${file} failed. ${reasonIn(report, said)}`);
    }
    if (leftAt.length > 0) {
      const log = phoneLogs(out).join("\n");
      if (!iosTookEveryBox(log, leftAt)) {
        printWhatHappened(out, relay.seen.slice(askedBefore), phone);
        throw new Error(
          `A box in .maestro/${file} was left before the taps left it, and the phone's log doesn't say iOS did it. So look for a fault in the app.`,
        );
      }
      console.error(
        `::warning::iOS took the keyboard away, because the app was busy for too long (issue 573). Every number was kept.\n${keyboardStory(log).join("\n")}`,
      );
    }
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
    savedByApp: phone.savedByApp,
    setReduceMotion: phone.setReduceMotion,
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
