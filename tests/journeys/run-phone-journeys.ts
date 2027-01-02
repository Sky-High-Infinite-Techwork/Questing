// Runs every phone journey on one simulated phone that is already on:
// `node run-phone-journeys.ts <iphone|android> <device id> <app file> <folder for proof>`.
// Journeys are tests/journeys/<section>/<number>-<name>.phone.ts. Build the server first.
import { execFileSync } from "node:child_process";
import { globSync, writeFileSync } from "node:fs";
import { loadavg } from "node:os";
import { basename, join } from "node:path";
import { inspect, parseArgs } from "node:util";

import { doFirstWork } from "./built-server.ts";
import { waitForCalm } from "./calm.ts";
import { hiddenProof, hideCodes } from "./hide-codes.ts";
import { createMaestro } from "./maestro.ts";
import { type PhoneJourney, phoneTools } from "./phone-journey.ts";
import { failedLine, phones } from "./phones.ts";
import { createRelay } from "./relay.ts";
import { startWorld } from "./world.ts";

const [kind, device, app, proof] = parseArgs({ allowPositionals: true }).positionals;
if ((kind !== "iphone" && kind !== "android") || !device || !app || !proof) {
  throw new Error("Give the kind of phone, its device id, the app file and a folder for proof.");
}
const phone = phones[kind](device, app);
const maestro = createMaestro(device);

/** What this machine is busy with. A machine with too much to do drops taps and answers too late. */
function busiest(): string {
  let list: string;
  try {
    list = execFileSync("ps", ["-A", "-o", "pcpu=,comm="], {
      encoding: "utf8",
      stdio: "pipe",
      timeout: 5_000,
      killSignal: "SIGKILL",
    });
  } catch {
    // Only a help for reading the log. It must never stop a run or take the place of a journey's error.
    return "What this machine is busy with couldn't be read.";
  }
  const programs = list
    .split("\n")
    .map((line) => ({ percent: Number.parseFloat(line), name: basename(line) }))
    .filter(({ percent }) => percent >= 5)
    .sort((one, other) => other.percent - one.percent)
    .slice(0, 6);
  const load = loadavg().map((number) => number.toFixed(1));
  const names = programs.map(({ percent, name }) => `${name} ${String(Math.round(percent))}%`);
  return `This machine's load: ${load.join(" ")}. Busiest: ${names.join(", ") || "nothing"}`;
}

const files = globSync("*/*.phone.ts", { cwd: import.meta.dirname }).sort();
if (files.length === 0) throw new Error("No phone journeys were found, so nothing was proven.");
console.info(`Phone journeys on ${kind}:\n${files.map((file) => `- ${file}`).join("\n")}`);

async function closeMaestro() {
  try {
    await maestro.close();
  } catch {
    process.exitCode = 1;
    console.error("Maestro couldn't close cleanly.");
  }
}

function readCodes(): readonly string[] | undefined {
  try {
    return maestro.codes();
  } catch {
    process.exitCode = 1;
    return undefined;
  }
}

const runJourney = async (file: string): Promise<void> => {
  console.info(`\n=== ${file}`);
  // Each journey gets its own world and a clean app, so their order never matters.
  const { folder, save } = hiddenProof(join(proof, file.replaceAll("/", "-")));
  const world = await startWorld();
  const relay = createRelay(world.serverUrl);
  const hide = (words: string) => hideCodes(words, maestro.codes());
  try {
    const tools = phoneTools({ maestro, phone, world, relay, proof: folder });
    if (maestro.canPublish) console.info(hide(busiest()));
    if (file === files[0] && phone.firstTaps !== undefined) {
      await tools.taps(phone.firstTaps);
      console.info(hide(busiest()));
      const seconds = await waitForCalm();
      console.info(
        `Waited ${String(seconds)} s for this machine to calm down.\n${hide(busiest())}`,
      );
    }
    // Before the phone gets busy with a new app, so the app never waits for a server that is still starting.
    const firstWork = await doFirstWork(world.serverUrl);
    console.info(`The server's first work took ${String(firstWork)} ms.`);
    phone.setNetwork(true);
    phone.setReduceMotion(true);
    phone.setLargeText(false);
    phone.installFresh();
    // Not before, or the last words of the app from the journey before would reach this one's server.
    await relay.open();
    const { journey } = (await import(`./${file}`)) as { journey: PhoneJourney };
    await journey(tools);
    console.info(`passed: ${file}`);
  } catch (error) {
    // The other journeys still run, so one red run shows everything that is broken.
    process.exitCode = 1;
    const codes = readCodes();
    if (codes !== undefined && maestro.canPublish) {
      console.error(hideCodes(busiest(), codes));
      console.error(hideCodes(failedLine(phone, kind, file, error), codes));
      console.error(hideCodes(inspect(error), codes));
      try {
        console.error(hideCodes(phone.whyAppStopped(), codes));
      } catch {
        console.error("The phone gave no report about the app.");
      }
      console.error(hideCodes(`What the server printed:\n${world.serverLog()}`, codes));
    } else {
      // Even a parse error may quote a text. Keep the journey and the kind of failure, never its words.
      const type =
        error instanceof SyntaxError
          ? "SyntaxError"
          : error instanceof TypeError
            ? "TypeError"
            : "Error";
      console.error(
        `::error::${file} failed on ${kind}. ${type}: codes unreadable, details withheld.`,
      );
    }
    await closeMaestro();
  } finally {
    // The world takes its texts away on stop. Without them, even late Maestro output is unsafe.
    const codes = readCodes();
    if (codes === undefined) {
      maestro.withholdOutput();
      console.error(
        "Sign-in codes couldn't be read. Proof withheld. Later tool output and proof withheld too.",
      );
      await closeMaestro();
    }
    try {
      await relay.close();
    } finally {
      world.stop();
    }
    if (codes !== undefined && maestro.canPublish) {
      try {
        writeFileSync(join(folder, "server.log"), world.serverLog());
        writeFileSync(
          join(folder, "relay.json"),
          JSON.stringify({ seen: relay.seen, buildAnswers: relay.buildAnswers }, null, 2),
        );
        let log;
        try {
          log = phone.log();
        } catch {
          console.error("The phone gave no log.");
        }
        if (log !== undefined) writeFileSync(join(folder, "phone.log"), log);
        save(codes);
      } catch {
        process.exitCode = 1;
        console.error(`Couldn't save the proof for ${file}.`);
      }
    }
  }
};

try {
  for (const file of files) await runJourney(file);
} catch (error) {
  // A world that won't stop isn't safe to reuse.
  process.exitCode = 1;
  try {
    if (maestro.canPublish) console.error(hideCodes(inspect(error), maestro.codes()));
    else console.error("The run stopped. Sign-in codes unreadable, details withheld.");
  } catch {
    console.error("The run stopped. Sign-in codes unreadable, details withheld.");
  }
} finally {
  await closeMaestro();
}
