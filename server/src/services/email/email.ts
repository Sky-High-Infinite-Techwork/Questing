// The email service: which one the server gets, and the stand-in used until a real provider is added.
import { appendFile } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { isDeepStrictEqual } from "node:util";

import { ServiceRefusal, type Email, type Services } from "../slots.ts";

type EmailService = Services["email"];

/** Puts one email where a test can read it. The key says which send it belongs to. */
export type DeliverEmail = (email: Email, key: string) => void | Promise<void>;

// Line breaks included. They would end the line that an address or subject is sent on.
const controlCharacter = /\p{Cc}/u;

/**
 * The stand-in delivers one email for each key, for as long as the server runs. A deliver function
 * that throws stands for an email that failed to send, and the same email can then try again. Its key
 * stays with it, because a real provider may have sent it before the error.
 */
export function createTestEmail(deliver: DeliverEmail): EmailService {
  const sent = new Map<string, { email: Email; delivery?: Promise<void> | undefined }>();
  return {
    send: async (key, { to, subject, text }) => {
      if ([key, to, subject, text].some((part) => !part.trim())) {
        throw new ServiceRefusal("invalid", "missing email key, address, subject or text");
      }
      if (controlCharacter.test(to) || controlCharacter.test(subject)) {
        throw new ServiceRefusal("invalid", "control character in email address or subject");
      }
      const email = { to, subject, text };
      const entry = sent.get(key) ?? { email };
      if (!isDeepStrictEqual(entry.email, email)) {
        throw new ServiceRefusal("invalid", "email changed");
      }
      // Saved before the wait, so the same email asked for twice at once still goes out once.
      sent.set(key, entry);
      entry.delivery ??= Promise.resolve()
        .then(() => deliver({ ...email }, key))
        .catch((error: unknown) => {
          entry.delivery = undefined;
          throw error;
        });
      return entry.delivery;
    },
  };
}

/**
 * Picks the email service from the server settings. Only a test server ever gets the stand-in, and
 * it needs a place to deliver to: the one passed in, or else the file named in QUESTING_EMAILS_FILE.
 * That name must be a full path, so a stray one can't fill the folder the server runs in.
 * Any other server refuses every email, so a forgotten setting can't save or show one. Call this
 * once for each server, because the stand-in remembers which keys were used.
 */
export function chooseEmail(
  settings: Readonly<Record<string, string | undefined>>,
  deliver?: DeliverEmail,
): EmailService {
  const file = settings.QUESTING_EMAILS_FILE;
  const chosen = deliver ?? (file && isAbsolute(file) ? deliverToFile(file) : undefined);
  if (settings.QUESTING_SITE !== "test" || !chosen) return refuseEmail;
  return createTestEmail(chosen);
}

const refuseEmail: EmailService = {
  send: () => Promise.reject(new Error("There is no email service on this server")),
};

/** One line of JSON for each email. Only the account that runs the server can read a file it makes. */
function deliverToFile(file: string): DeliverEmail {
  let lastLine = Promise.resolve();
  return (email) => {
    // One at a time, because a very large line is written in pieces and another could land between.
    const line = lastLine.then(() =>
      appendFile(file, JSON.stringify(email) + "\n", { mode: 0o600 }),
    );
    lastLine = line.catch(() => undefined);
    return line;
  };
}
