// Stops waiting for an email service that doesn't answer, so nothing that sends an email can hang.
import type { Services } from "../slots.ts";

type EmailService = Services["email"];

/** Well under the 20 seconds the app waits for an answer. */
const longestWaitMs = 10_000;

/**
 * Running out of time is unclear, not a refusal: the email may still go out. So a job repeats the same
 * call later, and an action tells the person that it wasn't sent.
 */
export function limitTime(email: EmailService, waitMs = longestWaitMs): EmailService {
  return {
    send: async (key, message) => {
      let timer: NodeJS.Timeout | undefined;
      const tooLong = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error("The email service didn't answer in time"));
        }, waitMs);
      });
      try {
        await Promise.race([email.send(key, message), tooLong]);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
