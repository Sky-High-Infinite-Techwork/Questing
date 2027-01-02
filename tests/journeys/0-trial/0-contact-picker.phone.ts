// Trial only, never merged. Repeats the tap on a contact to find why one did nothing (issue 805).
// Like the run that failed, every round has a fresh app, a new person and a contact list that never opened before.
import { type ChildProcess, spawn } from "node:child_process";
import { globSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import type { PhoneJourney } from "../phone-journey.ts";
import { newestCode } from "../texts.ts";

const limit = 110 * 60_000;
const isBusy = process.env.TRIAL_LOAD === "busy";
const step = "accounts/emergency-contact.yaml";

const timeIn = (line: string) => {
  const found = /^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d+)/.exec(line)?.[1];
  return found === undefined ? undefined : Date.parse(`${found.replace(" ", "T").slice(0, 23)}Z`);
};

/** What the phone wrote from the second opening of the contact list on, and everything in the 3 seconds after Maria's tap. */
function aboutTheTap(folder: string, isGood: boolean): string[] {
  const file = globSync("**/device-simulator.log", { cwd: folder })[0];
  if (file === undefined) return ["No phone log."];
  const lines = readFileSync(join(folder, file), "utf8").split("\n");
  const taps = lines.flatMap((line, at) => (/Tapping [\d.]+, [\d.]+/.test(line) ? [at] : []));
  // After a good one comes one more tap, on "Parent".
  const maria = taps.at(isGood ? -2 : -1);
  const opening = taps.at(isGood ? -3 : -2);
  const out = [`## ${String(lines.length)} lines, taps:`, ...taps.map((at) => lines[at] ?? "")];
  if (maria === undefined || opening === undefined) return [...out, "Too few taps."];
  const story =
    /Sending UIEvent type: 0|Tapping|enumerateContacts|digitizer|did(Dis)?appear|will(Dis)?appear|did become application key|CNContactPicker|gesture/i;
  const ours = /ContactsViewService\[|QuestingTest\[|maestro-driver|backboardd\[|SpringBoard\[/;
  out.push(
    "## from the second opening",
    ...lines
      .slice(opening, isGood ? taps.at(-1) : undefined)
      .filter((line) => ours.test(line) && story.test(line))
      .slice(0, 400)
      .map((line) => line.slice(0, 420)),
  );
  if (isGood) return out;
  const tapped = timeIn(lines[maria] ?? "") ?? 0;
  out.push(
    "## all of both apps, from 2 seconds before the tap to 3 after",
    ...lines
      .filter((line) => {
        const time = timeIn(line);
        return (
          time !== undefined &&
          time > tapped - 2000 &&
          time < tapped + 3000 &&
          /ContactsViewService\[|QuestingTest\[/.test(line)
        );
      })
      .slice(0, 1500)
      .map((line) => line.slice(0, 300)),
  );
  return out;
}

export const journey: PhoneJourney = async (phone) => {
  const { relay, taps, world, proof } = phone;
  const newest = (name: string) =>
    join(
      proof,
      globSync(`*-${name.replaceAll("/", "-")}`, { cwd: proof })
        .sort((one, other) => Number.parseInt(one) - Number.parseInt(other))
        .at(-1) ?? "",
    );
  phone.addContacts(join(import.meta.dirname, "../accounts/maria.vcf"));

  const results: string[] = [];
  const start = Date.now();
  let good = 0;
  let failed = 0;
  let neverGotThere = 0;
  for (let round = 1; round < 100; round += 1) {
    if (Date.now() - start > limit || failed >= 4 || neverGotThere >= 4) break;
    const number = `+1208555${String(100 + round).padStart(4, "0")}`;
    const began = Date.now();
    let result: string;
    try {
      await phone.cutSignal();
      phone.installFresh();
      phone.openApp();
      await taps("accounts/sign-up.yaml", {
        FIRST_NAME: "Robin",
        LAST_NAME: "Test",
        PHONE: number.slice(-10),
      });
      await phone.bringSignalBack();
      await taps("accounts/ask-again.yaml");
      await taps("trial/where-i-live.yaml", { CODE: newestCode(world.textsFile, number) });
    } catch (error) {
      neverGotThere += 1;
      results.push(`round ${String(round)} never got to the contacts: ${String(error)}`);
      continue;
    }
    const busy: ChildProcess[] = isBusy
      ? [1, 2, 3].map(() => spawn("yes", { stdio: "ignore" }))
      : [];
    const askedBefore = relay.seen.length;
    try {
      await taps(step);
      good += 1;
      result = "good";
      if (good <= 2) console.info(aboutTheTap(newest(step), true).join("\n"));
    } catch (error) {
      failed += 1;
      result = `FAILED: ${String(error)}`;
      console.info(`--- round ${String(round)} ${result}`);
      console.info(aboutTheTap(newest(step), false).join("\n"));
      const screen = globSync("screen.json", { cwd: newest(step) })[0];
      if (screen !== undefined)
        console.info(readFileSync(join(newest(step), screen), "utf8").slice(0, 8000));
      console.info(`The app asked ${String(relay.seen.length - askedBefore)} times.`);
      try {
        await taps("trial/again.yaml");
        result += "; a second tap worked";
      } catch {
        result += "; a second tap did nothing either";
      }
    } finally {
      for (const one of busy) one.kill();
    }
    const seconds = Math.round((Date.now() - began) / 1000);
    results.push(`round ${String(round)} ${result} ${String(seconds)} s`);
    console.info(`--- ${results.at(-1) ?? ""}`);
    // The phone's log is long, and this disk isn't.
    for (const log of globSync("*/device-simulator.log", { cwd: proof })) rmSync(join(proof, log));
  }
  console.info(
    `TRIAL RESULT ${isBusy ? "busy" : "calm"}: ${String(good)} good, ${String(failed)} failed, ${String(neverGotThere)} never got there\n${results.join("\n")}`,
  );
};
