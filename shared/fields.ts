// Checked field types that more than one action uses.
import { z } from "zod";

export const id = z.uuid();

/** A moment in UTC, like 2027-01-04T19:00:00Z. There is no year 0, and the database refuses it. */
export const moment = z.iso.datetime().refine((written) => !written.startsWith("0000"));

/** Ends the one session it was made with. The server makes it, and stores only its hash. */
export const endKey = z.string().min(1).max(200);

/** Proves that someone opened the link in an email. The server makes it, and stores only its hash. */
export const linkToken = z.string().min(1).max(200);

/** What a person types from a text, and when that code stops working. */
export const texted = {
  code: z.string().regex(/^\d{6}$/),
  codeSent: z.object({ expiresAt: moment }),
};

/** Money is whole cents. The cap is what the database column holds. */
export const cents = z.int32().min(0);

/** Required words, with the spaces around them removed. */
export function words(longest: number) {
  return z.string().trim().min(1).max(longest);
}

/** Where the next page of a list starts. The server makes it, and the app only sends it back. */
export const cursor = z.string().min(1).max(200);

/** A US mobile number, however it was typed. It comes out as +13075550100. */
export const usPhone = z
  .string()
  .regex(/^[\d\s().+-]+$/)
  .transform((typed) => typed.replace(/\D/g, "").replace(/^1/, ""))
  .pipe(z.string().regex(/^[2-9]\d{2}[2-9]\d{6}$/))
  .transform((digits) => `+1${digits}`);

/** One plain email address, however it was typed. It comes out in small letters, so it always compares. */
export const emailAddress = z.string().trim().toLowerCase().pipe(z.email().max(254));

/** A point on the map. */
export const position = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});

/** Where the phone was, once, when someone tapped something that needs it. */
export const reading = position.extend({
  /** The phone is this close to the point, or closer. */
  accuracyMeters: z.number().min(0),
  /** By the phone's clock. */
  readAt: moment,
});

/** The grid that hides a job's exact spot. One step is up to about 0.7 miles. */
const stepsPerDegree = 100;

function toGrid(degrees: number): number {
  return Math.round(degrees * stepsPerDegree) / stepsPerDegree;
}

/** Moves a point to the grid. The same point always lands on the same spot. */
export function roughly({ latitude, longitude }: z.output<typeof position>) {
  return { latitude: toGrid(latitude), longitude: toGrid(longitude) };
}

/** A point that is already on the grid. An exact point is refused, so it can't slip out. */
export const roughPosition = position.refine(
  (point) => {
    const rough = roughly(point);
    return point.latitude === rough.latitude && point.longitude === rough.longitude;
  },
  { error: "This point is too exact to share." },
);

/** A part of the map, by two of its corners. Check it with isUpright once it has all its fields. */
export const mapBox = z.object({ southWest: position, northEast: position });

export const isUpright = {
  check: ({ southWest, northEast }: z.output<typeof mapBox>) =>
    southWest.latitude < northEast.latitude && southWest.longitude < northEast.longitude,
  problem: { path: ["northEast"], error: "This corner must be north and east of the other." },
};

export const stateCode = z.string().regex(/^[A-Z]{2}$/);

/** Where a job is. */
export const jobPlace = position.extend({
  address: words(200),
  town: words(80),
  state: stateCode,
});

/** How far a worker will go, in miles. There is no limit. The cap is what the database column holds. */
export const travelRadius = z.int32().min(1);

export const emergencyContact = z.object({
  name: words(100),
  phone: usPhone,
  relationship: words(40),
});
