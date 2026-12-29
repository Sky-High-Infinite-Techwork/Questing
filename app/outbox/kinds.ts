// Which actions may wait on the phone and send later. An action that isn't here needs a signal, and
// a screen sends it with useAction. The whole app plan decides, so a section adds its own only when
// its plan says so. Safety actions never go in here.
import type { ActionName } from "../actions/contracts";

/**
 * "own": only the sender is affected, or it adds to a record.
 * "others": someone else depends on the answer, so it needs a short limit, and words that say it has
 * not happened yet.
 */
const kinds = {
  addEvidence: "own",
  addMaterials: "own",
  addProof: "own",
  addTool: "own",
  answerVisit: "own",
  blockVisitDate: "own",
  changeClock: "own",
  confirmAndPay: "own",
  markDone: "own",
  markNotificationsSeen: "own",
  postQuest: "own",
  ratePerson: "own",
  removeTool: "own",
  reportProblem: "own",
  /** Proven work only. Everything we hold needs a signal. */
  requestDataExport: "own",
  saveQuest: "own",
  sendEta: "own",
  sendFixPhoto: "own",
  sendMessage: "own",
  setFavorite: "own",
  setPush: "own",
  setShowcase: "own",
  /** Only for a worker who is already hired. Claiming a first-come quest is a race, so it needs a signal. */
  startQuest: "own",
  tipWorker: "own",
  unsaveQuest: "own",
  updateProfile: "own",

  applyToQuest: "others",
  cancelQuest: "others",
  decideDispute: "others",
  hire: "others",
  markOnMyWay: "others",
  offerToHelp: "others",
} as const satisfies Partial<Record<ActionName, "own" | "others">>;

/** An action that may wait on the phone. */
export type QueuedAction = keyof typeof kinds;

/** One that someone else depends on. */
export type OthersDepend = {
  [Name in QueuedAction]: (typeof kinds)[Name] extends "others" ? Name : never;
}[QueuedAction];

export function isQueuedAction(name: string): name is QueuedAction {
  return Object.hasOwn(kinds, name);
}
