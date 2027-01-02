// What a person is told when the check refuses their words or photo. Never a score or the matched word.
import type { ContentReason } from "./choices.ts";

/**
 * A photo has one line only, so nobody is told exactly what tripped it.
 * SIGN-OFF S17: the lines for harassing and sexual words aren't signed off yet.
 */
export const contentReasonLines: Readonly<Record<ContentReason, string>> = {
  illegal_or_unsafe: "It looks like it asks for something illegal or unsafe.",
  harassing_or_hateful: "Waiting for sign-off",
  sexual: "Waiting for sign-off",
  photo_not_allowed: "It looks like it shows something unsafe or not allowed.",
};
