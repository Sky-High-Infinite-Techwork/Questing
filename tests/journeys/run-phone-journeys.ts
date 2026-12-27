// Runs every phone journey on one simulated phone that is already on:
// `node run-phone-journeys.ts <iphone|android> <device id> <app file> <folder for proof>`.
// Journeys are tests/journeys/<section>/<number>-<name>.phone.ts. Build the server first.
import { execFileSync } from "node:child_process";
import { globSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { type PhoneJourney, phoneTools } from "./phone-journey.ts";
import { phones } from "./phones.ts";
import { createRelay } from "./relay.ts";
import { startWorld } from "./world.ts";

const [kind, device, app, proof] = parseArgs({ allowPositionals: true }).positionals;
if ((kind !== "iphone" && kind !== "android") || !device || !app || !proof) {
  throw new Error("Give the kind of phone, its device id, the app file and a folder for proof.");
}
const phone = phones[kind](device, app);

const files = globSync("*/*.phone.ts", { cwd: import.meta.dirname }).sort();
if (files.length === 0) throw new Error("No phone journeys were found, so nothing was proven.");
console.info(`Phone journeys on ${kind}:\n${files.map((file) => `- ${file}`).join("\n")}`);

for (const file of files) {
  console.info(`\n=== ${file}`);
  // Each journey gets its own world and a clean app, so their order never matters.
  const folder = join(proof, file.replaceAll("/", "-"));
  mkdirSync(folder, { recursive: true });
  const world = await startWorld();
  const relay = createRelay(world.serverUrl);
  try {
    phone.setNetwork(true);
    phone.setReduceMotion(true);
    phone.installFresh();
    // Not before, or the last words of the app from the journey before would reach this one's server.
    await relay.open();
    const { journey } = (await import(`./${file}`)) as { journey: PhoneJourney };
    await journey(phoneTools({ device, phone, world, relay, proof: folder }));
    console.info(`passed: ${file}`);
  } catch (error) {
    // The other journeys still run, so one red run shows everything that is broken.
    process.exitCode = 1;
    console.error(
      phone.isOn()
        ? `::error::${file} failed on ${kind}. ${error instanceof Error ? error.message : ""}`
        : `::error::The simulated ${kind} stopped by itself during ${file}. That is most likely the machine, not the app.`,
    );
    console.error(error);
    try {
      // Printed too, because the job's log is the only proof a cloud session can read.
      console.error(phone.whyAppStopped());
    } catch {
      console.error("The phone didn't say why the app stopped.");
    }
  } finally {
    if (kind === "iphone" && file.includes("5-saved-answers")) {
      // TEMPORARY, taken out before this merges: what the screen says about signal while the app doesn't.
      try {
        const words = ["--device", device, "hierarchy"];
        const screen = execFileSync("maestro", words, { timeout: 240_000, maxBuffer: 100_000_000 });
        const lines = screen.toString().split("\n");
        console.info(`On screen: ${String(lines.length)} lines`);
        for (const line of lines) {
          if (/signal|Sam in|bars/i.test(line)) console.info(`On screen: ${line.trim()}`);
        }
      } catch (error) {
        console.info("The screen couldn't be read.", error);
      }
    }
    writeFileSync(join(folder, "server.log"), world.serverLog());
    writeFileSync(
      join(folder, "relay.json"),
      JSON.stringify({ seen: relay.seen, buildAnswers: relay.buildAnswers }, null, 2),
    );
    await relay.close();
    world.stop();
    try {
      writeFileSync(join(folder, "phone.log"), phone.log());
    } catch {
      // A phone that stopped has no log to give. The journey has already failed by then.
      console.error("The phone gave no log, so it may have stopped.");
    }
  }
}
