// Runs the pretend payments service's own tests again, on the ledger that lasts.
import { keepLedgersIn, withTestSite } from "../../../../tests/payments-ledger.ts";

await withTestSite(async (db) => {
  keepLedgersIn(db);
  await import("./stand-in.test.ts");
});
