// Trial only, never merged. Repeats the tap on a contact to find why one did nothing (PR 802, run 53208818157).
import { globSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import { robin } from "../accounts/people.ts";
import type { PhoneJourney } from "../phone-journey.ts";
import { relayPort, stopLosingPath } from "../relay.ts";
import { newestCode } from "../texts.ts";

const limit = 110 * 60_000;

/** What the phone and Maestro's helper wrote around the last tap of a round. */
export function aroundLastTap(folder: string, most: number): string[] {
  const out: string[] = [];
  for (const file of globSync("**/*.log", { cwd: folder }).sort()) {
    const lines = readFileSync(join(folder, file), "utf8").split("\n");
    const taps = lines.flatMap((line, at) =>
      /POST \/(touch|swipe)|Tapping|Synthesi[sz]e event|Long press/i.test(line) ? [at] : [],
    );
    out.push(`## ${file}: ${String(lines.length)} lines`, ...taps.map((at) => lines[at] ?? ""));
    if (!file.startsWith("device")) continue;
    const isAbout =
      /touch|gesture|tap|cancel|ContactsUI|ContactViewService|ContactsPicker|CNContact|didSelect|hitTest|dismiss|presentation|UIRemote|viewservice/i;
    const noise = /XCTAutomationSupport|locationd|cfprefsd|FlyingFox/;
    const last = taps.at(-1);
    const from = last === undefined ? lines.length - 4000 : last - 1500;
    const about = lines
      .slice(Math.max(0, from), last === undefined ? undefined : last + 6000)
      .filter((line) => isAbout.test(line) && !noise.test(line))
      .map((line) => line.slice(0, 400));
    out.push(
      `## ${file} near the last tap, ${String(about.length)} lines`,
      ...about.slice(0, most),
    );
  }
  return out;
}

export const journey: PhoneJourney = async (phone) => {
  const { relay, taps, world, proof } = phone;
  await phone.cutSignal();
  phone.openApp();
  await taps("accounts/sign-up.yaml", {
    FIRST_NAME: robin.firstName,
    LAST_NAME: robin.lastName,
    PHONE: robin.phone.slice(-10),
  });
  await phone.bringSignalBack();
  await taps("accounts/ask-again.yaml");
  relay.loseReplies(true);
  await taps("accounts/lost-answer.yaml", {
    CODE: newestCode(world.textsFile, robin.phone),
    STOP_LOSING: `http://127.0.0.1:${String(relayPort)}${stopLosingPath}`,
  });
  phone.addContacts(join(import.meta.dirname, "../accounts/maria.vcf"));
  await taps("trial/to-contacts.yaml");

  const results: string[] = [];
  const shown = { good: 0 };
  const newest = () =>
    globSync("*-trial-*.yaml", { cwd: proof })
      .sort((one, other) => Number.parseInt(one) - Number.parseInt(other))
      .at(-1) ?? "";
  const start = Date.now();
  let failed = 0;
  for (let round = 1; Date.now() - start < limit && failed < 6; round += 1) {
    const way = round % 3 === 0 ? "settled" : "as-is";
    const began = Date.now();
    let problem: string | undefined;
    try {
      await taps(`trial/${way}.yaml`);
    } catch (error) {
      problem = String(error);
    }
    const folder = join(proof, newest());
    const good = problem === undefined;
    if (!good) failed += 1;
    const report = aroundLastTap(folder, good && shown.good >= 2 ? 0 : 500);
    if (good) shown.good += 1;
    console.info(
      `--- round ${String(round)} ${way} ${good ? "good" : "FAILED"}\n${report.join("\n")}`,
    );
    let after = "";
    if (!good) {
      try {
        const screen = readFileSync(join(folder, "screen.json"), "utf8");
        console.info(`--- screen.json near Maria\n${screen.replaceAll("\n", " ").slice(0, 6000)}`);
      } catch {
        console.info("No screen.json.");
      }
      try {
        await taps("trial/again.yaml");
        after = "a second tap worked";
      } catch {
        after = "a second tap did nothing either";
        await taps("trial/leave.yaml").catch(() => undefined);
      }
    }
    const seconds = Math.round((Date.now() - began) / 1000);
    results.push(
      `round ${String(round)} ${way} ${good ? "good" : `FAILED: ${problem ?? ""}; ${after}`} ${String(seconds)} s`,
    );
    // The phone's log is long, and this disk isn't.
    for (const log of globSync("*-trial-*/device-simulator.log", { cwd: proof }))
      rmSync(join(proof, log));
  }
  console.info(`TRIAL RESULT\n${results.join("\n")}`);
};
