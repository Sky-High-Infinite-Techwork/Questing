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

/** What the phone needs to act for one person. */
export type Session = Extract<ActionResult<typeof logIn>, { ok: true }>["data"];
export type Account = Extract<ActionResult<typeof loadMyAccount>, { ok: true }>["data"];

export interface Saved {
  readonly session: Session;
  /** The last account the server sent, for opening with no signal. Null before the first one. */
  readonly account: Account | null;
}

const KEY = "session";

/** Null when no one is signed in. Rejects when the phone cannot open its store. */
export async function readSaved(): Promise<Saved | null> {
  const text = await getItemAsync(KEY);
  if (text === null) return null;
  const { session, account } = parse(text);
  const signIn = logIn.output.safeParse(session);
  if (!signIn.success) return null;
  // An account an older app saved may not fit any more. The server still has it.
  const known = loadMyAccount.output.safeParse(account);
  return { session: signIn.data, account: known.success ? known.data : null };
}

/** Null forgets the person. Rejects when the phone cannot save it. */
export async function writeSaved(saved: Saved | null): Promise<void> {
  if (saved === null) return deleteItemAsync(KEY);
  await setItemAsync(KEY, JSON.stringify(saved), {
    // Stays on this phone. A new phone asks for a new code.
    keychainAccessible: AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  });
}

function parse(text: string): { session?: unknown; account?: unknown } {
  try {
    const saved: unknown = JSON.parse(text);
    return typeof saved === "object" && saved !== null ? saved : {};
  } catch {
    return {}; // Not something this app wrote whole, so no one is signed in.
  }
}
