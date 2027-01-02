// Works out where each waiting thing stands, from what is saved and what is on its way right now.
import { type QueuedAction, sameId, waitsForStopped } from "./kinds";
import type { Thing, Words } from "./things";

/** After this many slips by the server in a row, the person is told. It keeps trying. */
const MANY_ERRORS = 5;

/** The one that a held thing waits for. */
interface First {
  id: number;
  name: string;
  isRefused: boolean;
  /** Set when the check on words and photos hasn't answered about it. */
  unchecked?: "unchecked" | "needs yes" | undefined;
}

type State =
  /** It never left the phone. */
  | { at: "waiting" }
  /** One before it in line has not gone. */
  | { at: "held"; first: First }
  | { at: "sending" }
  /** It was sent, and no answer came. */
  | { at: "unsure" }
  /** Our check on words and photos can't answer now. It goes by itself once the check can. */
  | { at: "unchecked" }
  /** It goes once the person says yes to the check on words and photos. */
  | { at: "needs yes" }
  /** The server keeps slipping, on this or on a photo it uses. */
  | { at: "failed" }
  | { at: "refused"; reason: string }
  /** It waited past its limit, so it asks first. */
  | { at: "asking" }
  /** It went through. Show it as normal, until the screen's own data has it and this goes away. */
  | { at: "sent" };

export interface Waiting {
  readonly id: number;
  readonly action: QueuedAction;
  /** What the person made. Check it with the action's own contract before use. */
  readonly input: unknown;
  readonly questId: string | null;
  readonly words: Words;
  readonly since: Date;
  /**
   * It left the phone and no final answer came, so it may have gone through. Ask this and not
   * `state`, which shows one thing at a time.
   */
  readonly mayHaveRun: boolean;
  readonly state: State;
}

export function isPastLimit(thing: Thing, now: number): boolean {
  return now >= thing.askAt;
}

const lookOf = ({ stopped }: Thing) => (stopped === "no_yes" ? "needs yes" : "unchecked");

interface Place {
  readonly thing: Thing;
  /** The one it waits for in the end. Null when it may go. */
  readonly first: Thing | null;
  /** The check on words and photos stopped it, or one that it waits for. */
  readonly isStopped: boolean;
}

/**
 * Each thing waits for everything before it in its line. Only what the check on words and photos
 * stopped lets some others past, and `kinds.ts` says which.
 */
function findPlaces(things: readonly Thing[]): Place[] {
  const lines = new Map<string | null, Place[]>();
  for (const thing of things) {
    if (thing.stage === "done") continue;
    const line = thing.questId && sameId(thing.questId);
    const before = lines.get(line) ?? [];
    const first = before.find((one) => !one.isStopped || waitsForStopped(thing, one.thing));
    before.push({
      thing,
      first: first ? (first.first ?? first.thing) : null,
      isStopped: thing.stopped !== null || (first?.isStopped ?? false),
    });
    lines.set(line, before);
  }
  return [...lines.values()].flat();
}

/** Only these may go. The rest of their line waits for them. */
export function firstInLines(things: readonly Thing[]): Thing[] {
  return findPlaces(things).flatMap(({ thing, first }) => (first ? [] : [thing]));
}

/** `onTheirWay` holds the ids that are being sent right now. */
export function describeThings(
  things: readonly Thing[],
  onTheirWay: ReadonlySet<number>,
  now: number,
): Waiting[] {
  const firsts = new Map(findPlaces(things).map(({ thing, first }) => [thing.id, first]));

  /** Also during each new try, so the line doesn't change back and forth. */
  const isWaitingForCheck = ({ id, stage, stopped }: Thing) =>
    stage === "unchecked" || (stage === "sent" && stopped !== null && onTheirWay.has(id));

  function stateOf(thing: Thing): State {
    if (thing.stage === "done") return { at: "sent" };
    if (thing.stage === "refused") return { at: "refused", reason: thing.reason };
    if (isWaitingForCheck(thing)) return { at: lookOf(thing) };
    if (onTheirWay.has(thing.id)) return { at: "sending" };
    if (thing.stage === "sent") return { at: thing.errors >= MANY_ERRORS ? "failed" : "unsure" };
    const first = firsts.get(thing.id);
    if (first) {
      const { id, words } = first;
      const isRefused = first.stage === "refused";
      const unchecked = isWaitingForCheck(first) ? lookOf(first) : undefined;
      return { at: "held", first: { id, name: words.name, isRefused, unchecked } };
    }
    if (isPastLimit(thing, now)) return { at: "asking" };
    return { at: thing.errors >= MANY_ERRORS ? "failed" : "waiting" };
  }

  return things.map((thing) => ({
    id: thing.id,
    action: thing.action,
    input: thing.input,
    questId: thing.questId,
    words: thing.words,
    since: new Date(thing.happenedAt),
    mayHaveRun: thing.stage === "sent" || thing.mayHaveRun || onTheirWay.has(thing.id),
    state: stateOf(thing),
  }));
}
