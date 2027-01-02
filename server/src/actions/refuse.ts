// The refusals any action can give, with their words.
import type { CommonFailure } from "@questing/shared/action";

const refusals: Record<CommonFailure, { status: number; message: string }> = {
  not_signed_in: { status: 401, message: "Please sign in and try again." },
  not_allowed: { status: 403, message: "You can't do that." },
  not_found: { status: 404, message: "We couldn't find that. Update the app and try again." },
  bad_input: { status: 400, message: "Something is missing or not right. Check it and try again." },
  too_many_tries: { status: 429, message: "Too many tries. Wait a bit and try again." },
  account_closed: { status: 403, message: "Your account is closed. Your account page says why." },
  // A handler can fail after it saved something, so this never says that nothing happened.
  server_error: {
    status: 500,
    message: "Something went wrong, so this may not have gone through. Check before you try again.",
  },
  update_needed: {
    status: 426,
    message: "Update Questing to keep going. Anything waiting to send is safe on this phone.",
  },
  still_running: { status: 409, message: "This is still going through. Give it a few seconds." },
  // SIGN-OFF S17: the words for an item that waits for the check, and for the person's yes to it.
  not_checked_yet: { status: 409, message: "Waiting for sign-off" },
  check_not_agreed: { status: 403, message: "Waiting for sign-off" },
  taken_back: { status: 409, message: "You took this back, so it didn't go through." },
};

type Refused<Code extends CommonFailure> = { ok: false; code: Code; message: string };

export function refuse<Code extends CommonFailure>(code: Code): Refused<Code> {
  return { ok: false, code, message: refusals[code].message };
}

export function isCommon(code: string): code is CommonFailure {
  return Object.hasOwn(refusals, code);
}

/** A section's own failure, like a wrong code, is an expected answer. */
export function statusOf(code: string): number {
  return isCommon(code) ? refusals[code].status : 422;
}
