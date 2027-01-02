// Keeps who is signed in on this phone, in the phone's secure store. Everything is one record, so a
// saved account can never end up beside another person's sign-in.
import type { ActionResult } from "@questing/shared/action";
import { loadMyAccount, logIn } from "@questing/shared/actions/accounts";
import {
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  deleteItemAsync,
  getItemAsync,
  setItemAsync,
} from "expo-secure-store";

import { moveEndKeyHere } from "../store/end-keys";

/** What the server sends when someone signs up or logs in. */
export type Started = Extract<ActionResult<typeof logIn>, { ok: true }>["data"];
/** What the phone needs to act for one person. The end key has its own place: see store/end-keys.ts. */
export type Session = Omit<Started, "endKey">;
export type Account = Extract<ActionResult<typeof loadMyAccount>, { ok: true }>["data"];

export interface Saved {
  readonly session: Session;
  /** The last account the server sent, for opening with no signal. Null before the first one. */
  readonly account: Account | null;
}

/** Someone signed out, and what they saved may still be here. It takes the place of their sign-in. */
interface Leaving {
  /** Their account's id. */
  readonly leaving: string;
}

const KEY = "session";

/** Null when no one is signed in. Rejects when the phone cannot open its store, or save there. */
export async function readSaved(): Promise<Saved | Leaving | null> {
  const text = await getItemAsync(KEY);
  if (text === null) return null;
  const { session, account, leaving } = parse(text);
  const leaver = logIn.output.shape.accountId.safeParse(leaving);
  if (leaver.success) return { leaving: leaver.data };
  const signIn = logIn.output.safeParse(session);
  if (!signIn.success) return null;
  const { endKey, ...mine } = signIn.data;
  // An older app kept the key here. Left here, signing out would lose it, and the server never hear.
  if (endKey !== undefined) await moveEndKeyHere(endKey);
  // An account an older app saved may not fit any more. The server still has it.
  const known = loadMyAccount.output.safeParse(account);
  return { session: mine, account: known.success ? known.data : null };
}

/** Null forgets the person. Rejects when the phone cannot save it. */
export async function writeSaved(saved: Saved | Leaving | null): Promise<void> {
  if (saved === null) return deleteItemAsync(KEY);
  await setItemAsync(KEY, JSON.stringify(saved), {
    // Stays on this phone. A new phone asks for a new code.
    keychainAccessible: AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  });
}

function parse(text: string): { session?: unknown; account?: unknown; leaving?: unknown } {
  try {
    const saved: unknown = JSON.parse(text);
    return typeof saved === "object" && saved !== null ? saved : {};
  } catch {
    return {}; // Not something this app wrote whole, so no one is signed in.
  }
}
