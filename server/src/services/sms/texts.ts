// The texts service: which one the server gets, and the stand-in used until a real provider is added.
import { appendFile } from "node:fs/promises";
import { isAbsolute } from "node:path";

import type { Services } from "../slots.ts";

type Texts = Services["sms"];

/** A code, or the words of a notice. */
export type Text = Readonly<{ phone: string } & ({ code: string } | { words: string })>;

/** Puts one text where a test can read it. If it fails, the text was not sent. */
export type DeliverText = (text: Text) => void | Promise<void>;

/**
 * The stand-in keeps nothing itself. A deliver function that throws stands for a text that failed to
 * send, and one that does nothing stands for a text that was sent and never arrived.
 */
export function createTestTexts(deliver: DeliverText): Texts {
  return {
    sendCode: async (phone, code) => {
      await deliver({ phone, code });
    },
    sendNotice: async (phone, words) => {
      await deliver({ phone, words });
    },
  };
}

/**
 * Picks the texts service from the server settings. Only a test server ever gets the stand-in. It
 * needs a place to deliver to: the one passed in, or else the file named in QUESTING_TEXTS_FILE.
 * That name must be a full path, so a stray one can't fill the folder the server runs in.
 * Any other server refuses every text, so a forgotten setting can't save or show a code.
 */
export function chooseTexts(
  settings: Readonly<Record<string, string | undefined>>,
  deliver?: DeliverText,
): Texts {
  const file = settings.QUESTING_TEXTS_FILE;
  const chosen = deliver ?? (file && isAbsolute(file) ? deliverToFile(file) : undefined);
  if (settings.QUESTING_SITE !== "test" || !chosen) return refuseTexts;
  return createTestTexts(chosen);
}

const refuseText = () => Promise.reject(new Error("There is no texts service on this server"));
const refuseTexts: Texts = { sendCode: refuseText, sendNotice: refuseText };

/** One line of JSON for each text. Only the account that runs the server can read a file it makes. */
function deliverToFile(file: string): DeliverText {
  return (text) => appendFile(file, JSON.stringify(text) + "\n", { mode: 0o600 });
}
