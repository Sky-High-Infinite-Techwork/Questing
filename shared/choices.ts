// Every fixed list of choices. Each one matches the database enum of the same name, and a test checks it.
import { z } from "zod";

/** Auto follows the phone. */
export const colorMode = z.enum(["light", "dark", "auto"]);
export type ColorMode = z.infer<typeof colorMode>;

export const checkStatus = z.enum(["running", "passed", "adverse_action"]);
export type CheckStatus = z.infer<typeof checkStatus>;

export const standingReason = z.enum([
  "abusing_disputes",
  "scamming",
  "crime",
  "safety_threat",
  "copyright",
]);
export type StandingReason = z.infer<typeof standingReason>;

export const questKind = z.enum(["paid", "help"]);
export type QuestKind = z.infer<typeof questKind>;

export const questStatus = z.enum([
  "open",
  "private",
  "booked",
  "on_the_way",
  "working",
  "proof_sent",
  "fix_asked",
  "dispute",
  "done",
  "canceled",
]);
export type QuestStatus = z.infer<typeof questStatus>;

/** Why a post with nobody booked ended by itself. */
export const endedBecause = z.enum(["expired", "job_passed", "account_closed"]);
export type EndedBecause = z.infer<typeof endedBecause>;

export const payUnit = z.enum(["job", "hour"]);
export type PayUnit = z.infer<typeof payUnit>;

export const hiringMode = z.enum(["apply", "first_come"]);
export type HiringMode = z.infer<typeof hiringMode>;

export const audience = z.enum(["everyone", "favorites_first", "regulars"]);
export type Audience = z.infer<typeof audience>;

export const materialsPlan = z.enum(["none", "poster_supplies", "worker_buys"]);
export type MaterialsPlan = z.infer<typeof materialsPlan>;

export const toolSource = z.enum(["worker_brings", "poster_has"]);
export type ToolSource = z.infer<typeof toolSource>;

export const repeatRule = z.enum(["weekly", "every_two_weeks", "monthly"]);
export type RepeatRule = z.infer<typeof repeatRule>;

export const offerStatus = z.enum(["waiting", "hired", "declined", "withdrawn"]);
export type OfferStatus = z.infer<typeof offerStatus>;

export const proofKind = z.enum(["before_photo", "after_photo", "video", "note"]);
export type ProofKind = z.infer<typeof proofKind>;

export const materialsKind = z.enum(["receipt", "own_materials"]);
export type MaterialsKind = z.infer<typeof materialsKind>;

export const materialsStatus = z.enum(["waiting", "approved", "countered", "declined"]);
export type MaterialsStatus = z.infer<typeof materialsStatus>;

export const extraWorkStatus = z.enum(["pending", "accepted", "denied", "posted_as_new"]);
export type ExtraWorkStatus = z.infer<typeof extraWorkStatus>;

export const paymentStatus = z.enum([
  "hold_placed",
  "hold_failed",
  "hold_released",
  "waiting_on_confirm",
  "paused_for_dispute",
  "paid",
  "split",
  "refunded",
]);
export type PaymentStatus = z.infer<typeof paymentStatus>;

export const ratingMeasure = z.enum([
  "quality_of_work",
  "on_time",
  "communication",
  "professionalism",
  "friendliness",
  "clear_instructions",
  "pays_promptly",
  "accurate_posting",
  "respectful",
]);
export type RatingMeasure = z.infer<typeof ratingMeasure>;

export const scoreMarkKind = z.enum(["strike", "no_show"]);
export type ScoreMarkKind = z.infer<typeof scoreMarkKind>;

export const visitAnswer = z.enum(["waiting", "yes", "pass", "blocked"]);
export type VisitAnswer = z.infer<typeof visitAnswer>;

export const reportReason = z.enum([
  "work_not_right",
  "no_show",
  "payment_problem",
  "unsafe",
  "harassment",
  "not_as_described",
  "other",
]);
export type ReportReason = z.infer<typeof reportReason>;

export const disputeStatus = z.enum([
  "reported",
  "fix_requested",
  "fix_refused",
  "open",
  "decided",
  "appealed",
  "finished",
]);
export type DisputeStatus = z.infer<typeof disputeStatus>;

export const disputeOutcome = z.enum(["pay_worker", "split", "refund_poster", "close_case"]);
export type DisputeOutcome = z.infer<typeof disputeOutcome>;

export const strikeChoice = z.enum(["worker", "poster", "both", "neither"]);
export type StrikeChoice = z.infer<typeof strikeChoice>;

export const adminEntryKind = z.enum(["team_note", "action"]);
export type AdminEntryKind = z.infer<typeof adminEntryKind>;

export const safetyAlertKind = z.enum(["silent_panic", "workplace_accident", "trip_share"]);
export type SafetyAlertKind = z.infer<typeof safetyAlertKind>;

export const exportKind = z.enum(["proven_work", "full_data"]);
export type ExportKind = z.infer<typeof exportKind>;

export const exportStatus = z.enum(["queued", "ready", "sent", "failed"]);
export type ExportStatus = z.infer<typeof exportStatus>;

export const recordingConsent = z.enum(["one_party", "all_party"]);
export type RecordingConsent = z.infer<typeof recordingConsent>;

/** Where the checked words or photo were sent. A name is a person's own, and a dispute is a report, evidence or an appeal. */
export const contentPlace = z.enum([
  "post",
  "edit",
  "extra_work",
  "message",
  "proof",
  "fix",
  "offer",
  "profile",
  "name",
  "visit_note",
  "dispute",
]);
export type ContentPlace = z.infer<typeof contentPlace>;

export const contentAnswer = z.enum(["fine", "no", "not_sure"]);
export type ContentAnswer = z.infer<typeof contentAnswer>;

export const contentReason = z.enum([
  "illegal_or_unsafe",
  "harassing_or_hateful",
  "sexual",
  "photo_not_allowed",
]);
export type ContentReason = z.infer<typeof contentReason>;
