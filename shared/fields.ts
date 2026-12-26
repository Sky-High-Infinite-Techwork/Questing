// Checked field types that more than one action uses.
import { z } from "zod";

export const id = z.uuid();

/** A moment in UTC, like 2027-01-04T19:00:00Z. */
export const moment = z.iso.datetime();

/** Money is whole cents. The cap is what the database column holds. */
export const cents = z.int32().min(0);

/** Required words, with the spaces around them removed. */
export function words(longest: number) {
  return z.string().trim().min(1).max(longest);
}

/** A US mobile number, however it was typed. It comes out as +13075550100. */
export const usPhone = z
  .string()
  .regex(/^[\d\s().+-]+$/)
  .transform((typed) => typed.replace(/\D/g, "").replace(/^1/, ""))
  .pipe(z.string().regex(/^[2-9]\d{2}[2-9]\d{6}$/))
  .transform((digits) => `+1${digits}`);

/** A point on the map. */
export const position = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});

/** Where a job is. */
export const jobPlace = position.extend({
  address: words(200),
  town: words(80),
  state: z.string().regex(/^[A-Z]{2}$/),
});
