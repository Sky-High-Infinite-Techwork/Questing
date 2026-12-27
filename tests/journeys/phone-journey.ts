// The steps a phone journey is made of. A journey file exports `journey`, and the same file runs on
// both phones.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { globSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { appId, type Phone } from "./phones.ts";
import type { Relay } from "./relay.ts";
import type { World } from "./world.ts";

const flows = fileURLToPath(new URL("../../.maestro/", import.meta.url));

/**
 * Maestro puts its helper on the phone the first time. Doing that again takes minutes on the iPhone.
 * On GitHub the iPhone already has it, put there while the app was being built.
 */
let hasHelper = process.env.HAS_MAESTRO_HELPER === "1";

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

/** Puts Maestro's own reasons in the run's log, so nobody has to download anything to see them. */
function printReasons(folder: string): void {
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
    mkdirSync(out, { recursive: true });
    // The relay is in this program, so waiting must not stop it from answering the app.
    const maestro = spawn(
      "maestro",
      [
        ...["--device", device, "test", "-e", `APP_ID=${appId}`],
        ...(hasHelper ? ["--no-reinstall-driver"] : []),
        ...["--format", "junit", "--output", join(out, "report.xml"), "--test-output-dir", out],
        join(flows, file),
      ],
      { stdio: "inherit", timeout: 600_000 },
    );
    const [status] = (await once(maestro, "close")) as [number | null];
    hasHelper = true;
    if (status !== 0) {
      printReasons(out);
      throw new Error(`The taps in .maestro/${file} failed.`);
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
