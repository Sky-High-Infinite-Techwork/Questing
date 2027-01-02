// Which actions may wait on the phone and send later. An action that isn't here needs a signal, and
// a screen sends it with useAction. The whole app plan decides, so a section adds its own only when
// its plan says so. Safety actions never go in here.
import { z } from "zod";

import type { ActionInput } from "@questing/shared/action";
import { id } from "@questing/shared/fields";

import { type ActionName, type ContractOf, contracts } from "../actions/contracts";

interface Kind<Name extends ActionName> {
  /**
   * "own": only the sender is affected, or it adds to a record.
   * "others": someone else depends on the answer, so it needs a short limit, and words that say it
   * has not happened yet.
   */
  readonly affects: "own" | "others";
  /**
   * What it still waits for when the check on words and photos stopped something before it in line.
   * It goes past everything else that the check stopped. Without this it goes past nothing.
   */
  readonly waitsFor?: readonly ActionName[];
  /** It waits only when these are the same in both, such as two messages in one chat. */
  readonly same?: readonly (keyof ActionInput<ContractOf<Name>>)[];
  /** It goes past one that the check refused, and waits only for one that may still go. */
  readonly passesRefused?: true;
}

type AnyKind = Omit<Kind<ActionName>, "same"> & { readonly same?: readonly string[] };

/** Mark done waits for the proof, and these come after it. */
const afterDone = { affects: "own", waitsFor: ["markDone"] } as const;
const afterDoneForOthers = { affects: "others", waitsFor: ["markDone"] } as const;
const waitsForNothing = { affects: "own", waitsFor: [] } as const;

const kinds = {
  addEvidence: { affects: "own", waitsFor: ["reportProblem"] },
  addMaterials: waitsForNothing,
  addProof: waitsForNothing,
  addTool: { affects: "own", waitsFor: ["addTool", "removeTool"], same: ["name"] },
  answerVisit: { affects: "own", waitsFor: ["answerVisit"], same: ["visitId"] },
  blockVisitDate: { affects: "own", waitsFor: ["blockVisitDate"], same: ["regularId", "date"] },
  changeClock: afterDone,
  confirmAndPay: afterDone,
  /** The server takes no proof or materials after it. */
  markDone: { affects: "own", waitsFor: ["addProof", "addMaterials"] },
  markNotificationsSeen: waitsForNothing,
  postQuest: waitsForNothing,
  ratePerson: afterDone,
  removeTool: { affects: "own", waitsFor: ["addTool", "removeTool"], same: ["name"] },
  reportProblem: waitsForNothing,
  /** Proven work only. Everything we hold needs a signal. */
  requestDataExport: waitsForNothing,
  saveQuest: { affects: "own", waitsFor: ["saveQuest", "unsaveQuest"], same: ["questId"] },
  sendEta: afterDone,
  sendFixPhoto: waitsForNothing,
  sendMessage: {
    affects: "own",
    waitsFor: ["sendMessage"],
    same: ["chatId"],
    passesRefused: true,
  },
  setFavorite: { affects: "own", waitsFor: ["setFavorite"], same: ["personId"] },
  setPush: { affects: "own", waitsFor: ["setPush"] },
  setShowcase: { affects: "own", waitsFor: ["setShowcase"], same: ["portfolioItemId"] },
  /** Only for a worker who is already hired. Claiming a first-come quest is a race, so it needs a signal. */
  startQuest: afterDone,
  tipWorker: afterDone,
  unsaveQuest: { affects: "own", waitsFor: ["saveQuest", "unsaveQuest"], same: ["questId"] },
  /** An old change must not land on top of a new one. */
  updateProfile: { affects: "own", waitsFor: ["updateProfile"] },

  applyToQuest: { affects: "others", waitsFor: ["applyToQuest"], same: ["questId"] },
  cancelQuest: afterDoneForOthers,
  decideDispute: { affects: "others", waitsFor: ["decideDispute"], same: ["disputeId"] },
  hire: afterDoneForOthers,
  markOnMyWay: afterDoneForOthers,
  offerToHelp: { affects: "others", waitsFor: ["offerToHelp"], same: ["questId"] },
} as const satisfies { readonly [Name in ActionName]?: Kind<Name> };

/** An action that may wait on the phone. */
export type QueuedAction = keyof typeof kinds;

/** One that someone else depends on. */
export type OthersDepend = {
  [Name in QueuedAction]: (typeof kinds)[Name]["affects"] extends "others" ? Name : never;
}[QueuedAction];

export function isQueuedAction(name: string): name is QueuedAction {
  return Object.hasOwn(kinds, name);
}

interface InLine {
  readonly action: QueuedAction;
  readonly input: unknown;
  readonly stage: string;
}

/** Whether something waits for an earlier one that the check on words and photos stopped. */
export function waitsForStopped(thing: InLine, earlier: InLine): boolean {
  const kind: AnyKind = kinds[thing.action];
  if (!kind.waitsFor) return true;
  if (!kind.waitsFor.includes(earlier.action)) return false;
  if (kind.passesRefused && earlier.stage === "refused") return false;
  return (kind.same ?? []).every((key) => valueOf(thing, key) === valueOf(earlier, key));
}

/** Whether its input says what it is about. Without that, nobody can tell what has to wait for it. */
export function hasItsKeys(action: QueuedAction, input: unknown): boolean {
  const kind: AnyKind = kinds[action];
  const isObject = z.looseObject({}).safeParse(input).success;
  return isObject && (kind.same ?? []).every((key) => readKey(action, input, key).success);
}

/** What the server makes of a value, because it can be written in more than one way. */
function valueOf({ action, input }: InLine, key: string): string {
  const { data } = readKey(action, input, key);
  return JSON.stringify(id.safeParse(data).success ? sameId(String(data)) : data);
}

function readKey(action: QueuedAction, input: unknown, key: string) {
  const { shape }: { shape: Readonly<Record<string, z.ZodType>> } = contracts[action].input;
  return (shape[key] ?? z.never()).safeParse((input as Readonly<Record<string, unknown>>)[key]);
}

/** The database reads an id in big and small letters as the same one. */
export const sameId = (written: string) => written.toLowerCase();
