// Works out where each waiting thing stands, from what is saved and what is on its way right now.
import type { QueuedAction } from "./kinds";
import type { Thing, Words } from "./things";

/** After this many slips by the server in a row, the person is told. It keeps trying. */
const MANY_ERRORS = 5;

type State =
  /** It never left the phone. */
  | { at: "waiting" }
  /** The first one in its line has not gone. */
  | { at: "held"; first: { id: number; name: string; isRefused: boolean } }
  | { at: "sending" }
  /** It was sent, and no answer came. */
  | { at: "unsure" }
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
  readonly state: State;
}

/** While it is on its way, or no answer came, changing it could do it twice. */
export const isOnItsWay = ({ state }: Waiting): boolean =>
  state.at === "sending" || state.at === "unsure";

export function isPastLimit(thing: Thing, now: number): boolean {
  return now >= thing.askAt;
}

/** The first in each line. Only these may go. The rest of the line waits for them. */
export function firstInLines(things: readonly Thing[]): Thing[] {
  const lines = new Map<string | null, Thing>();
  for (const thing of things) {
    if (thing.stage !== "done" && !lines.has(thing.questId)) lines.set(thing.questId, thing);
  }
  return [...lines.values()];
}

/** `onTheirWay` holds the ids that are being sent right now. */
export function describeThings(
  things: readonly Thing[],
  onTheirWay: ReadonlySet<number>,
  now: number,
): Waiting[] {
  const firsts = new Map(firstInLines(things).map((first) => [first.questId, first]));

  function stateOf(thing: Thing): State {
    if (thing.stage === "done") return { at: "sent" };
    if (thing.stage === "refused") return { at: "refused", reason: thing.reason };
    if (onTheirWay.has(thing.id)) return { at: "sending" };
    if (thing.stage === "sent") return { at: thing.errors >= MANY_ERRORS ? "failed" : "unsure" };
    const first = firsts.get(thing.questId);
    if (first && first.id !== thing.id) {
      const isRefused = first.stage === "refused";
      return { at: "held", first: { id: first.id, name: first.words.name, isRefused } };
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
    state: stateOf(thing),
  }));
}
