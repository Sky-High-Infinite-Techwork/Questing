// The steps a phone journey is made of. A journey file exports `journey`, and the same file runs on
// both phones.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, globSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { appId, type Phone } from "./phones.ts";
import type { Relay } from "./relay.ts";
import type { World } from "./world.ts";

const flows = fileURLToPath(new URL("../../.maestro/", import.meta.url));

/** Maestro puts its helper on the phone the first time. Doing that again takes minutes on the iPhone. */
let hasHelper = false;

export interface PhoneTools {
  readonly world: World;
  readonly relay: Relay;
  /** The commit written inside the built app file. */
  readonly commitInApp: string | undefined;
  readonly openApp: () => void;
  readonly closeApp: () => void;
  /**
   * Runs one file of taps from .maestro/ on the open app, like "smoke/tabs.yaml".
   * Starting Maestro takes a while, so a few longer files beat many short ones.
   */
  readonly taps: (file: string) => Promise<void>;
  readonly cutSignal: () => Promise<void>;
  readonly bringSignalBack: () => Promise<void>;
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

/** Maestro's own words for what went wrong, like: App crashed (SIGABRT). */
function reasonIn(report: string): string {
  if (!existsSync(report)) return "Maestro gave no reason.";
  const [, reason] = /<failure[^>]*>([^<]*)</.exec(readFileSync(report, "utf8")) ?? [];
  return reason ?? "Maestro gave no reason.";
}

/** Puts the end of Maestro's logs in the run's log, so nobody has to download anything to see them. */
function printLogs(folder: string): void {
  for (const file of globSync("**/{report.xml,*.log}", { cwd: folder })) {
    const lines = readFileSync(join(folder, file), "utf8").trimEnd().split("\n");
    console.error(`--- the end of ${file}\n${lines.slice(-60).join("\n")}`);
  }
}

export function phoneTools({ device, phone, world, relay, proof }: Setup): PhoneTools {
  let count = 0;
  const taps: PhoneTools["taps"] = async (file) => {
    count += 1;
    const out = join(proof, `${String(count)}-${file.replaceAll("/", "-")}`);
    const report = join(out, "report.xml");
    mkdirSync(out, { recursive: true });
    // The relay is in this program, so waiting must not stop it from answering the app.
    const maestro = spawn(
      "maestro",
      [
        ...["--device", device, "test", "-e", `APP_ID=${appId}`],
        ...(hasHelper ? ["--no-reinstall-driver"] : []),
        ...["--format", "junit", "--output", report, "--test-output-dir", out],
        join(flows, file),
      ],
      // This timer never keeps the run alive, unlike the "timeout" setting when Maestro can't start.
      { stdio: "inherit", signal: AbortSignal.timeout(600_000) },
    );
    // Ends at once with an error when Maestro can't start or takes too long.
    const [status] = (await once(maestro, "close").catch((cause: unknown) => {
      printLogs(out);
      throw new Error(`Maestro couldn't start or finish .maestro/${file}.`, { cause });
    })) as [number | null];
    hasHelper = true;
    if (status !== 0) {
      printLogs(out);
      throw new Error(`The taps in .maestro/${file} failed. ${reasonIn(report)}`);
    }
  };
  return {
    world,
    relay,
    commitInApp: phone.commitInApp(),
    taps,
    openApp: phone.openApp,
    closeApp: phone.closeApp,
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
        await new Promise((done) => setTimeout(done, 3000));
        phone.screenshot(join(proof, `${name}-${look}.png`));
      }
      phone.setLook("light");
    },
  };
}
