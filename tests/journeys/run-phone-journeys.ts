// Runs every phone journey on one simulated phone that is already on:
// `node run-phone-journeys.ts <iphone|android> <device id> <app file> <folder for proof>`.
// Journeys are tests/journeys/<section>/<number>-<name>.phone.ts. Build the server first.
import { globSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inspect, parseArgs } from "node:util";

import { hideCodes, hideCodesIn } from "./hide-codes.ts";
import { type PhoneJourney, phoneTools } from "./phone-journey.ts";
import { phones } from "./phones.ts";
import { createRelay } from "./relay.ts";
import { codesIn } from "./texts.ts";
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
    await relay.open();
    phone.setNetwork(true);
    phone.setReduceMotion(true);
    phone.installFresh();
    const { journey } = (await import(`./${file}`)) as { journey: PhoneJourney };
    await journey(phoneTools({ device, phone, world, relay, proof: folder }));
    console.info(`passed: ${file}`);
  } catch (error) {
    // The other journeys still run, so one red run shows everything that is broken.
    process.exitCode = 1;
    const hide = (words: string) => hideCodes(words, codesIn(world.textsFile));
    console.error(
      phone.isOn()
        ? hide(`::error::${file} failed on ${kind}. ${error instanceof Error ? error.message : ""}`)
        : `::error::The simulated ${kind} stopped by itself during ${file}. That is most likely the machine, not the app.`,
    );
    console.error(hide(inspect(error)));
  } finally {
    // Stopping the world takes its texts away.
    const codes = codesIn(world.textsFile);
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
    hideCodesIn(folder, codes);
  }
}
