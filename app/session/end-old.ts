// Tells the server about sign-ins that are over on this phone, one end key at a time.
import { createSend } from "../actions/send";
import { createEnding } from "../outbox/end-sign-ins";

/** Asking again can't change these. An older server doesn't know the key, or Sign out itself. */
const lastWords: readonly string[] = ["bad_input", "not_found", "not_signed_in"];

export function createOldEnding(serverUrl: string) {
  // A key goes with no sign-in, so whoever is signed in by now is never touched.
  const send = createSend({ serverUrl, readSessionToken: () => Promise.resolve(null) });
  return createEnding(async (endKey) => {
    const answer = await send("signOut", { endKey });
    return answer.ok || lastWords.includes(answer.code);
  });
}
