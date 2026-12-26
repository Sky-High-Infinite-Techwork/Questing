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
  workerUnavailable: refusal(
    "worker_unavailable",
    "One of the people you picked can’t be asked. Pick someone else.",
  ),
  extraWorkNotOpen: refusal(
    "extra_work_not_open",
    "That extra work can’t be posted as its own quest anymore.",
  ),
  questGone: refusal("not_found", "This quest is no longer up."),
  oldPage: refusal("bad_input", "This list has changed. Pull down to load it again."),
} as const;
