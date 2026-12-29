// The words a person sees when posting refuses something. One home, so an edit and a post match.

function refusal<const Code extends string>(code: Code, message: string) {
  return { ok: false, code, message } as const;
}

export const refusals = {
  idNotVerified: refusal("id_not_verified", "Verify your ID first."),
  outsideArea: refusal(
    "outside_area",
    "Questing isn’t open there yet. Pick a place in Lincoln County, Wyoming.",
  ),
  startsInPast: refusal("starts_in_past", "The start time passed. Pick a new time."),
  unknownJobType: refusal("bad_input", "Pick a job type from the list."),
  headStartTooLong: refusal("bad_input", "Favorites can go first for up to 1 week."),
  videoOff: refusal(
    "bad_input",
    "Videos aren’t ready yet. Ask for photos or a written note instead.",
  ),
  workerUnavailable: refusal(
    "worker_unavailable",
    "One of the people you picked can’t be asked. Pick someone else.",
  ),
  extraWorkNotOpen: refusal(
    "extra_work_not_open",
    "That extra work can’t be posted as its own quest anymore.",
  ),
  alreadyHired: refusal("already_hired", "Someone is already booked, so the terms are locked."),
  questClosed: refusal("quest_closed", "This quest is over, so it can’t be changed."),
  kindCannotChange: refusal(
    "kind_cannot_change",
    "A paid job and a help request can’t trade places. Post a new quest instead.",
  ),
  offersWaiting: refusal(
    "offers_waiting",
    "People have already offered on this. Post a new quest to change that.",
  ),
  jobNotLive: refusal("job_not_live", "This job isn’t live anymore, so you can’t add to it."),
  helpHasNoPay: refusal("bad_input", "A help request has no pay."),
  questGone: refusal("not_found", "This quest is no longer up."),
  oldPage: refusal("bad_input", "This list has changed. Pull down to load it again."),
} as const;

export function extraWorkWaiting(workerFirstName: string) {
  return refusal("extra_work_waiting", `${workerFirstName} hasn’t answered your last one yet.`);
}
