// How far apart two points are, and whether a location reading proves someone is at a job.
import type { z } from "zod";

import type { position, reading } from "./fields.ts";

type Position = z.output<typeof position>;
type Reading = z.output<typeof reading>;

const earthRadiusMeters = 6_371_000;
const onSiteMeters = 150;
const roughestMeters = 100;
const longestGapMs = 2 * 60_000;

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/** In a straight line over the ground, not along roads. */
export function metersBetween(from: Position, to: Position): number {
  const north = Math.sin(toRadians(to.latitude - from.latitude) / 2);
  const east = Math.sin(toRadians(to.longitude - from.longitude) / 2);
  const share =
    north ** 2 + Math.cos(toRadians(from.latitude)) * Math.cos(toRadians(to.latitude)) * east ** 2;
  // Rounding can push this just past 1 for opposite sides of the earth.
  return 2 * earthRadiusMeters * Math.asin(Math.sqrt(Math.min(1, share)));
}

/**
 * Whether a reading is exact enough, and close enough in time to the tap it was made for.
 * Both times are the phone's. Never compare with when it arrived, because a tap may wait for signal.
 */
export function isClearReading({ accuracyMeters, readAt }: Reading, tappedAt: Date): boolean {
  // The phone often reads just after the tap, so the gap counts both ways.
  const gapMs = Math.abs(tappedAt.getTime() - new Date(readAt).getTime());
  // Some phones say 0 when they don't know how exact they are.
  return accuracyMeters > 0 && accuracyMeters <= roughestMeters && gapMs <= longestGapMs;
}

/** The two answers that are not "on_site" are also the ways startQuest can fail. */
export function checkOnSite(
  job: Position,
  reading: Reading | undefined,
  tappedAt: Date,
): "on_site" | "not_on_site" | "location_unclear" {
  if (!reading || !isClearReading(reading, tappedAt)) return "location_unclear";
  return metersBetween(job, reading) <= onSiteMeters ? "on_site" : "not_on_site";
}
