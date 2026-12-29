// What the phone's secure store remembers about each person's saved things: the key that opens them,
// since when they are locked, and how many things of theirs were deleted unsent.
import { getItemAsync, setItemAsync } from "expo-secure-store";
import { z } from "zod";

import { onThisPhone } from "./on-this-phone";

const NAME = "saved-keys";

// Loose, so an older app doesn't drop what a newer one added.
const person = z.looseObject({
  /** Null when nothing of theirs is saved. */
  key: z.string().nullable(),
  /** Null while they are signed in. */
  lockedAt: z.iso.datetime().nullable(),
  /** Deleted because they were away too long. Kept until they are told. */
  neverSent: z.number(),
});
const people = z.record(z.string(), person);

/** By account id. All in one record, so no key can end up beside another person's name. */
export type People = z.infer<typeof people>;
export type Person = z.infer<typeof person>;

/** Something is there, and it can never be read again. */
export class DamagedKeysError extends Error {}

/** Rejects when the phone can't open its secure store. That does not mean the keys are gone. */
export async function readPeople(): Promise<People> {
  const text = await getItemAsync(NAME);
  if (text === null) return {};
  try {
    return people.parse(JSON.parse(text));
  } catch (cause) {
    throw new DamagedKeysError("The saved keys are damaged.", { cause });
  }
}

export async function writePeople(changed: People): Promise<void> {
  await setItemAsync(NAME, JSON.stringify(changed), onThisPhone);
}
