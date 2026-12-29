// The email service: which one the server gets, and the stand-in used until a real provider is added.
import { appendFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";

import { ServiceRefusal, type Email, type Services } from "../slots.ts";

type EmailService = Services["email"];

export type DeliverEmail = (email: Email) => void | Promise<void>;

/**
 * The stand-in delivers one email for each key, for as long as the server runs. A deliver function
 * that throws stands for an email that failed to send, and the same key can then try again. A blank
 * address, subject or text is refused, because it can only be a mistake in our own code.
 */
export function createTestEmail(deliver: DeliverEmail): EmailService {
  const sent = new Map<string, { email: Email; delivery: Promise<void> }>();
  return {
    send: async (key, { to, subject, text }) => {
      if ([key, to, subject, text].some((part) => !part.trim())) {
        throw new ServiceRefusal("invalid", "missing email key, address, subject or text");
      }
      const email = { to, subject, text };
      const earlier = sent.get(key);
      if (earlier) {
        if (!isDeepStrictEqual(earlier.email, email)) {
          throw new ServiceRefusal("invalid", "email changed");
        }
        return earlier.delivery;
      }
      const delivery = Promise.resolve(email).then(deliver);
      // Saved before the wait, so the same email asked for twice at once still goes out once.
      sent.set(key, { email, delivery });
      try {
        await delivery;
      } catch (error) {
        sent.delete(key);
        throw error;
      }
    },
  };
}

/**
 * Picks the email service from the server settings. Only a test server ever gets the stand-in, and
 * it needs a place to deliver to: the one passed in, or else the file named in QUESTING_EMAILS_FILE.
 * Any other server refuses every email, so a forgotten setting can't save or show one. Call this
 * once for each server, because the stand-in remembers which keys were used.
 */
export function chooseEmail(
  settings: Readonly<Record<string, string | undefined>>,
  deliver?: DeliverEmail,
): EmailService {
  const file = settings.QUESTING_EMAILS_FILE;
  const chosen = deliver ?? (file ? deliverToFile(file) : undefined);
  if (settings.QUESTING_SITE !== "test" || !chosen) return refuseEmail;
  return createTestEmail(chosen);
}

const refuseEmail: EmailService = {
  send: () => Promise.reject(new Error("There is no email service on this server")),
};

/** One line of JSON for each email. Only the account that runs the server can read a file it makes. */
function deliverToFile(file: string): DeliverEmail {
  return (email) => appendFile(file, JSON.stringify(email) + "\n", { mode: 0o600 });
}
