// Lets a journey, which runs apart from the server, ask the pretend payments service to fail.
import { readFile } from "node:fs/promises";

import type { Services } from "../slots.ts";
import type { PaymentControl, TakeControls } from "./stand-in.ts";

// The type check fails here when the service gets a call that this list lacks.
const calls: Record<keyof Services["payments"], true> = {
  hold: true,
  capture: true,
  release: true,
  payout: true,
  findHold: true,
  readHold: true,
};

/**
 * Each line is one control, just as JSON.stringify writes it. A line counts once it has its line
 * break, and is used once. Only add lines: if used ones change or go, every call fails, but a file
 * written again with exactly the used lines looks like nothing new. Use a new file for each server,
 * because the used lines are kept in memory and a new server would use them again.
 */
export function takeFromFile(file: string): TakeControls {
  let used = "";
  // The stand-in asks again only after the last answer, so no two reads overlap.
  return async () => {
    const text = await readIfThere(file);
    if (!text.startsWith(used)) throw new Error("used payments controls were changed: " + file);
    const added = text.slice(used.length, text.lastIndexOf("\n") + 1);
    const controls = added.split("\n").slice(0, -1).map(readControl);
    used += added;
    return controls;
  };
}

/** The journey makes the file when it first needs it. */
async function readIfThere(file: string) {
  try {
    return await readFile(file, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return "";
    throw error;
  }
}

/** Stops on a line it doesn't know, so a typo can't make a journey pass without its failure. */
function readControl(line: string): PaymentControl {
  const control: unknown = JSON.parse(line);
  // JSON.parse keeps only the last of two fields with one name. Written out again, the line differs.
  if (!isControl(control) || JSON.stringify(control) !== line) {
    throw new Error("not a payments control: " + line);
  }
  return control;
}

function isControl(value: unknown): value is PaymentControl {
  if (typeof value !== "object" || value === null || !("do" in value)) return false;
  // Every control has two fields. One more would be ignored, so it is a mistake.
  if (Object.keys(value).length !== 2) return false;
  const call = "call" in value && typeof value.call === "string" ? value.call : "";
  switch (value.do) {
    case "decline_next":
      return ["hold", "capture", "payout"].includes(call);
    case "go_down_next":
    case "lose_next_reply":
      return Object.hasOwn(calls, call);
    case "repeat_error":
      return "key" in value && typeof value.key === "string";
    case "expire":
      return "hold" in value && typeof value.hold === "string";
    default:
      return false;
  }
}
