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
  outsideHours: refusal(
    "bad_input",
    "A job runs between 5:00 AM and 11:00 PM on one day, for at least 30 minutes.",
  ),
  tooFarAhead: refusal("bad_input", "Pick a day this month or next month."),
  claimRangeOff: refusal("bad_input", "Pick 5 to 30 minutes."),
  payOutsideLimits: refusal(
    "bad_input",
    "Pay starts at $10 for a job, or $8 an hour, and goes up to $99,999.",
  ),
  extraPayOutsideLimits: refusal("bad_input", "Extra work starts at $5 and goes up to $99,999."),
  headStartTooLong: refusal("bad_input", "Favorites can go first for up to 1 week."),
  videoOff: refusal(
    "bad_input",
    "Videos aren’t ready yet. Ask for photos or a written note instead.",
  ),
  favoritesOff: refusal(
    "bad_input",
    "Favorites first isn’t ready yet. Post it to everyone nearby instead.",
  ),
  regularsOff: refusal(
    "bad_input",
    "Repeating jobs aren’t ready yet. Post it as a one-time job instead.",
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
  firstComeStays: refusal(
    "first_come_stays",
    "This stays first come, first served. To change it, cancel this quest and post a new one.",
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
