// Logs a person in on the welcome, for any phone journey that needs to be past it.
import type { PhoneTools } from "./phone-journey.ts";
import { newestCode } from "./texts.ts";

/** The app must be open on the welcome, and the person must have finished signing up. Ends on Home, or where `then` shows. */
export async function logIn(
  { taps, world }: PhoneTools,
  { firstName, phone }: { readonly firstName: string; readonly phone: string },
  then = `Good .*, ${firstName}`,
): Promise<void> {
  await taps("accounts/log-in.yaml", { PHONE: phone.slice(-10) });
  const code = newestCode(world.textsFile, phone);
  await taps("accounts/type-code.yaml", { CODE: code, THEN: then });
}
