// Trial for issue 427 only, never merged. Repeats "join the waitlist once the signal is back".
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { text } from "node:stream/consumers";
import { setTimeout as pause } from "node:timers/promises";

import { robin } from "../accounts/people.ts";
import type { PhoneJourney } from "../phone-journey.ts";
import { newestCode } from "../texts.ts";
import { summary } from "./verdict.ts";

const longestMs = 110 * 60_000;
const mostRounds = 45;

export const journey: PhoneJourney = async (phone) => {
  const { taps, world } = phone;
  const notes: string[] = [];
  for (const host of ["127.0.0.1", "::1"]) {
    const server = createServer((ask, reply) => {
      void text(ask).then((said) => {
        for (const line of said.split("\n")) {
          notes.push(line);
          console.info(`app ${line}`);
        }
        reply.writeHead(204).end();
      });
    }).listen(4311, host);
    server.unref();
    try {
      await once(server, "listening");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EAFNOSUPPORT") throw error;
    }
  }

  await phone.cutSignal();
  phone.openApp();
  await taps("accounts/sign-up.yaml", {
    FIRST_NAME: robin.firstName,
    LAST_NAME: robin.lastName,
    PHONE: robin.phone.slice(-10),
  });
  await phone.bringSignalBack();
  await taps("accounts/ask-again.yaml");
  await taps("accounts/type-code.yaml", {
    CODE: newestCode(world.textsFile, robin.phone),
    THEN: "Where do you live\\?",
  });

  const rounds: { name: string; from: string; to: string; passed: boolean }[] = [];
  const startedAt = Date.now();
  try {
    while (rounds.length < mostRounds && Date.now() - startedAt < longestMs) {
      const isHarmlessFirst = rounds.length % 3 === 2;
      const name = isHarmlessFirst ? "harmless tap first" : "as it is now";
      console.info(`\n=== round ${String(rounds.length + 1)}: ${name}`);
      await phone.cutSignal();
      const before = notes.length;
      // Getting ready can lose a tap too. That isn't what this trial counts.
      for (let tries = 1; ; tries += 1) {
        try {
          await taps("trial/no-signal.yaml");
          break;
        } catch (error) {
          console.info(`TRIAL getting ready failed, try ${String(tries)}`);
          if (tries === 3) throw error;
        }
      }
      await phone.pictures("no-signal");
      // The app must be telling us things, or a silent round would look like a lost tap.
      const told = notes.slice(before).some((line) => line.includes("join answer: no_signal"));
      assert.ok(told, "The app's notes don't arrive, so this trial can't tell anything.");
      const from = new Date().toISOString();
      await phone.bringSignalBack();
      let passed = true;
      try {
        await taps(isHarmlessFirst ? "trial/harmless-first.yaml" : "accounts/waitlist.yaml");
      } catch {
        passed = false;
      }
      await pause(4000);
      rounds.push({ name, from, to: new Date().toISOString(), passed });
      console.info(
        summary(rounds, notes)
          .split("\n")
          .slice(rounds.length - 1)
          .join("\n"),
      );
    }
  } finally {
    // Again at the end, because a note can arrive late.
    console.info(`\n=== TRIAL RESULT\n${summary(rounds, notes)}`);
  }
};
