// The payments service: which one the server gets. Part B adds the real provider.
import type { Services } from "../slots.ts";
import { takeFromFile } from "./control-file.ts";
import type { Ledger } from "./ledger.ts";
import { createTestPayments } from "./stand-in.ts";

type Payments = Services["payments"];

/**
 * Picks the payments service from the server settings. Only a test server with a ledger ever gets
 * the stand-in. Any other server refuses every call, so a forgotten setting can't pretend that
 * someone paid. Call this once for each server, because the ledger and the controls belong together.
 * QUESTING_PAYMENTS_FILE names a file where a journey asks for failures. Only a test server reads it.
 */
export function choosePayments(
  settings: Readonly<Record<string, string | undefined>>,
  ledger?: Ledger,
): Payments {
  if (settings.QUESTING_SITE !== "test" || !ledger) return refusePayments;
  const file = settings.QUESTING_PAYMENTS_FILE;
  return createTestPayments(ledger, file ? takeFromFile(file) : undefined);
}

// Not a ServiceRefusal, because the lookups must never say that nothing happened.
const refuse = () => Promise.reject(new Error("There is no payments service on this server"));

const refusePayments: Payments = {
  hold: refuse,
  capture: refuse,
  release: refuse,
  payout: refuse,
  findHold: refuse,
  readHold: refuse,
};
