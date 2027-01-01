// The end keys of sign-ins, in the phone's secure store. An end key can only end its own sign-in, so
// it may stay after someone signs out with no signal, until the server has it. Never clear these.
import { getItemAsync, setItemAsync } from "expo-secure-store";
import { z } from "zod";

import { createInOrder } from "./in-order";
import { onThisPhone } from "./on-this-phone";

const NAME = "end-keys";

const saved = z.object({
  /** For the sign-in in use now. */
  current: z.string().nullable(),
  /** For sign-ins that are over here, but maybe not on the server yet. */
  toEnd: z.array(z.string()),
});
type Saved = z.infer<typeof saved>;

const inOrder = createInOrder();

async function read(): Promise<Saved> {
  const text = await getItemAsync(NAME);
  try {
    return saved.parse(JSON.parse(text ?? ""));
  } catch {
    return { current: null, toEnd: [] }; // None yet, or damaged, and then no key can be read from it.
  }
}

function change(next: (now: Saved) => Saved): Promise<void> {
  return inOrder(async () => {
    await setItemAsync(NAME, JSON.stringify(next(await read())), onThisPhone);
  });
}

/** Moves the key in use to the list. A key the server already knows is over does no harm there. */
function retire({ current, toEnd }: Saved): Saved {
  return { current: null, toEnd: current === null ? toEnd : [...toEnd, current] };
}

/** Someone signed in. A sign-in that was never signed out goes on the list. */
export const keepEndKey = (key: string) =>
  change((now) => (now.current === key ? now : { ...retire(now), current: key }));

/** An older app kept this key with the sign-in. Nothing changes when it is here already, or a newer one is. */
export const moveEndKeyHere = (key: string) =>
  change((now) =>
    now.current !== null || now.toEnd.includes(key) ? now : { ...now, current: key },
  );

/** They signed out. Call this before anything else is deleted. */
export const endLater = () => change(retire);

/** Oldest first. */
export const readKeysToEnd = () => inOrder(async () => (await read()).toEnd);

/** The server answered for this key. */
export const removeKeyToEnd = (key: string) =>
  change((now) => ({ ...now, toEnd: now.toEnd.filter((waiting) => waiting !== key) }));
