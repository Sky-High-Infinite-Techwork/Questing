// Sends what waits on the phone: each thing once, in order, and only ever as the person who made it.
// It belongs to one open store and one sign-in. When either changes, close it and open another.
import type { ActionInput, CommonFailure } from "@questing/shared/action";

import type { ActionName, ContractOf } from "../actions/contracts";
import { createSend, type Send } from "../actions/send";
import { isPhoneFull } from "../store/database";
import type { Store } from "../store/people-store";
import type { QueuedAction } from "./kinds";
import { createSignal } from "./signal";
import { describeThings, firstInLines, isPastLimit, type Waiting } from "./states";
import * as saved from "./things";
import type { AboutAction, Thing } from "./things";

const SECOND = 1000;
/** How long to wait after each try that didn't work. The last one repeats. */
const pauses = [5, 15, 30, 60, 120, 300].map((seconds) => seconds * SECOND);
/** After the server says "too many tries". Nothing goes before this is over. */
const SLOW_DOWN = 60 * SECOND;
const MOST_AT_ONCE = 3;
/** A timer for more than 24 days goes off at once instead, over and over. */
const LONGEST_TIMER = 24 * 60 * 60 * SECOND;
/** With these answers this try did nothing. An earlier one still may have. */
const didNothing: ReadonlySet<string> = new Set<CommonFailure>([
  "not_signed_in",
  "update_needed",
  "too_many_tries",
]);

interface OutboxSetup {
  readonly store: Pick<Store, "accountId" | "read" | "write">;
  /** The sign-in of the person the store belongs to. Everything is sent with it, whoever comes next. */
  readonly signIn: { readonly accountId: string; readonly token: string };
  /** Like https://api.example.com, with no slash at the end. */
  readonly serverUrl: string;
  /** Loads these again. Rejects when it couldn't, and then it is asked again later. */
  readonly refresh: (reads: readonly ActionName[]) => Promise<void>;
  /** Sending stopped, because the server ended this sign-in. Lock the store. Nothing was lost. */
  readonly onSignInEnded: () => void;
  /** Sending stopped, because this app is too old. Nothing was lost. */
  readonly onUpdateNeeded: () => void;
}

type SaveResult =
  /** "full" means the phone has no space left. */
  { ok: true; id: number } | { ok: false; why: "full" | "failed" };

/** Nothing changed unless it says "saved". "too late" means it is on its way, or already went. */
type ChangeResult = "saved" | "full" | "failed" | "too late";

type RemoveResult =
  /** It never ran, and it never will. */
  | "removed"
  /** It already went through. */
  | "too late"
  /** It may have gone through, and only the server can say. It is still here. */
  | "no signal"
  | "failed";

export interface Outbox {
  /** Saves it, and sends it as soon as it can. Never shown before it is saved. Never rejects. */
  readonly enqueue: <Name extends QueuedAction>(
    action: Name,
    input: ActionInput<ContractOf<Name>>,
    about: AboutAction<Name>,
  ) => Promise<SaveResult>;
  /** Everything on the phone, oldest first. The same array until something changes. */
  readonly list: () => readonly Waiting[];
  /** Calls back after each change to the list. Returns how to stop. */
  readonly subscribe: (onChange: () => void) => () => void;
  /** Only for one that never left the phone or was refused. It keeps its place. */
  readonly change: <Name extends QueuedAction>(
    id: number,
    action: Name,
    input: ActionInput<ContractOf<Name>>,
  ) => Promise<ChangeResult>;
  /** Takes it back from the server first, if it may have got there. */
  readonly remove: (id: number) => Promise<RemoveResult>;
  /** "Try again" and "Send it". */
  readonly retry: (id: number) => Promise<ChangeResult>;
  /** Something changed for the better, such as the app coming to the front or the network returning. */
  readonly tryNow: () => void;
  /** Nothing is sent or saved after this. An answer still on its way is dropped, and asked for again. */
  readonly close: () => void;
}

interface Pause {
  tries: number;
  until: number;
}

export async function openOutbox({
  store,
  signIn,
  serverUrl,
  refresh,
  onSignInEnded,
  onUpdateNeeded,
}: OutboxSetup): Promise<Outbox> {
  if (signIn.accountId !== store.accountId) {
    throw new Error("The sign-in and the store must belong to the same person.");
  }
  const send = createSend({ serverUrl, readSessionToken: () => Promise.resolve(signIn.token) });
  const signal = createSignal(serverUrl);
  const listeners = new Set<() => void>();

  let things = await saved.readThings(store);
  /** Things something is being done about, each until it is over. */
  const busy = new Map<number, Promise<unknown>>();
  const onTheirWay = new Set<number>();
  const pausedThings = new Map<number, Pause>();
  let noSignal: Pause | null = null;
  let slowDownUntil = 0;
  let isStopped = false;
  /** Asked again after every wait, because it can change during one. */
  const isOver = () => isStopped;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let shown = describeThings(things, onTheirWay, Date.now());

  function show(): void {
    if (isOver()) return;
    shown = describeThings(things, onTheirWay, Date.now());
    listeners.forEach((onChange) => {
      onChange();
    });
  }

  async function reload(): Promise<void> {
    // If this fails, the old list is still right enough: each step checks the row before it acts.
    things = await saved.readThings(store).catch(() => things);
    show();
  }

  function stop(): void {
    onTheirWay.clear();
    show();
    isStopped = true;
    clearTimeout(timer);
  }

  /** Starts everything that may go now, and comes back when the next one may. */
  function go(): void {
    clearTimeout(timer);
    if (isOver()) return;
    const now = Date.now();
    const quietUntil = Math.max(slowDownUntil, noSignal?.until ?? 0);
    const waiting = [...firstInLines(things), ...things.filter(({ stage }) => stage === "done")]
      .filter((thing) => !busy.has(thing.id) && canGo(thing, now))
      .map((thing) => ({
        thing,
        from: Math.max(quietUntil, pausedThings.get(thing.id)?.until ?? 0),
      }));
    for (const { thing, from } of waiting) {
      if (from <= now && busy.size < MOST_AT_ONCE) void whileBusy(thing.id, () => handle(thing));
    }
    // One that reaches its limit starts asking, and nothing else would show that.
    const limits = things.filter(({ stage }) => stage === "new").map(({ askAt }) => askAt);
    const later = [...waiting.map(({ from }) => from), ...limits].filter((time) => time > now);
    if (later.length === 0) return;
    timer = setTimeout(
      () => {
        show();
        go();
      },
      Math.min(...later, now + LONGEST_TIMER) - now,
    );
  }

  /** Nothing else touches this thing until the task is over. */
  function whileBusy<Result>(id: number, task: () => Promise<Result>): Promise<Result> {
    const working = task().finally(async () => {
      onTheirWay.delete(id);
      await reload();
      busy.delete(id);
      go();
    });
    busy.set(id, working);
    return working;
  }

  async function handle(thing: Thing): Promise<void> {
    try {
      if (thing.stage === "done") await finish(thing);
      else await sendThing(thing);
    } catch {
      pause(thing); // The phone couldn't save, or the screens couldn't load. Both are tried again.
    }
  }

  async function sendThing(thing: Thing): Promise<void> {
    if (!(await hasSignal()) || isOver()) return;
    if (thing.stage === "sent" && isPastLimit(thing, Date.now())) {
      const wasRefused = await stopLateOne(thing);
      if (!wasRefused) return;
    }
    // Saved first, so if the app dies on the way it knows this may have gone through.
    if (!(await saved.markSent(store, thing)) || isOver()) return;
    onTheirWay.add(thing.id);
    show();
    const { requestId, happenedAt } = thing;
    // The types checked the input when it was saved. It goes out exactly as it was.
    const input = thing.input as ActionInput<ContractOf<QueuedAction>>;
    const answer = await send(thing.action, input, { requestId, happenedAt });
    if (isOver()) return;
    const isPutBack = !answer.ok && didNothing.has(answer.code);
    if (isPutBack) await saved.putBack(store, thing);
    noteAnswer(answer);
    if (isPutBack) return;
    if (answer.ok) {
      await saved.markDone(store, thing);
      return;
    }
    switch (answer.code) {
      case "server_error":
        pause(thing);
        await saved.countErrors(store, thing, thing.errors + 1);
        return;
      case "still_running":
        pause(thing);
        return;
      case "no_signal":
        return;
      default:
        await saved.markRefused(store, thing, answer.message);
    }
  }

  /**
   * For one that waited past its limit and may have been sent. It must not run now without the person
   * saying so. True when the server already refused it, so sending it again only gets the reason.
   */
  async function stopLateOne(thing: Thing): Promise<boolean> {
    const outcome = await takeBack(thing);
    if (outcome === "taken_back") await saved.markTakenBack(store, thing);
    if (outcome === "already_done") await saved.markDone(store, thing);
    if (outcome === null) pause(thing);
    return outcome === "already_refused";
  }

  /** Null when it can't be told yet. */
  async function takeBack({ requestId }: Thing) {
    const answer = await send("takeBack", { requestId });
    if (isOver()) return null;
    noteAnswer(answer);
    return answer.ok ? answer.data.outcome : null;
  }

  /** It went through. It goes from the phone once the screens have it from the server. */
  async function finish(thing: Thing): Promise<void> {
    if (thing.refreshes.length > 0) await refresh(thing.refreshes);
    if (!isOver()) await saved.deleteAnswered(store, thing);
  }

  async function hasSignal(): Promise<boolean> {
    const isThere = await signal.isThere();
    noSignal = isThere ? null : longer(noSignal);
    return isThere;
  }

  /** What an answer means for everything here, and not only for the thing it was about. */
  function noteAnswer(answer: Awaited<ReturnType<Send>>): void {
    if (!answer.ok && answer.code === "no_signal") {
      signal.lost();
      noSignal = longer(noSignal);
      return;
    }
    signal.found();
    noSignal = null;
    if (answer.ok) return;
    if (answer.code === "too_many_tries") slowDownUntil = Date.now() + SLOW_DOWN;
    if (answer.code === "not_signed_in" || answer.code === "update_needed") {
      stop();
      (answer.code === "not_signed_in" ? onSignInEnded : onUpdateNeeded)();
    }
  }

  function pause(thing: Thing): void {
    pausedThings.set(thing.id, longer(pausedThings.get(thing.id) ?? null));
  }

  async function enqueue<Name extends QueuedAction>(
    action: Name,
    input: ActionInput<ContractOf<Name>>,
    about: AboutAction<Name>,
  ): Promise<SaveResult> {
    try {
      const id = await saved.addThing(store, action, input, about);
      await reload();
      tryNow();
      return { ok: true, id };
    } catch (error) {
      return { ok: false, why: isPhoneFull(error) ? "full" : "failed" };
    }
  }

  /** For what the person changes in one that the server never did. */
  async function edit(
    thing: Thing | undefined,
    save: (thing: Thing) => Promise<boolean>,
  ): Promise<ChangeResult> {
    if (!thing) return "too late";
    try {
      if (!(await save(thing))) return "too late";
    } catch (error) {
      return isPhoneFull(error) ? "full" : "failed";
    }
    await reload();
    tryNow();
    return "saved";
  }

  async function retry(id: number): Promise<ChangeResult> {
    const thing = things.find((one) => one.id === id);
    if (thing?.stage !== "sent") return edit(thing, (one) => saved.startAgain(store, one));
    tryNow(); // It may have gone through, so it keeps its request id.
    return "saved";
  }

  async function remove(id: number): Promise<RemoveResult> {
    while (busy.has(id)) await busy.get(id)?.catch(() => null);
    const thing = things.find((one) => one.id === id);
    if (!thing || thing.stage === "done") return "too late";
    try {
      if (thing.stage === "sent") return await whileBusy(id, () => removeSent(thing));
      const isGone = await saved.deleteUnsent(store, thing);
      await reload();
      go();
      return isGone ? "removed" : "failed";
    } catch {
      return "failed";
    }
  }

  async function removeSent(thing: Thing): Promise<RemoveResult> {
    if (!(await hasSignal())) return "no signal";
    const outcome = await takeBack(thing);
    if (outcome === null) return noSignal ? "no signal" : "failed";
    if (outcome === "already_done") {
      await saved.markDone(store, thing);
      return "too late";
    }
    await saved.deleteAnswered(store, thing);
    return "removed";
  }

  function tryNow(): void {
    noSignal = null;
    pausedThings.clear();
    go();
  }

  go();
  return {
    enqueue,
    list: () => shown,
    subscribe: (onChange) => {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    change: (id, action, input) =>
      edit(
        things.find((thing) => thing.id === id && thing.action === action),
        (thing) => saved.changeInput(store, thing, input),
      ),
    remove,
    retry,
    tryNow,
    close: stop,
  };
}

function canGo(thing: Thing, now: number): boolean {
  if (thing.stage === "new") return !isPastLimit(thing, now);
  return thing.stage !== "refused";
}

/** Several that fail together count as one try. */
function longer(before: Pause | null): Pause {
  const now = Date.now();
  if (before && before.until > now) return before;
  const tries = before ? before.tries + 1 : 0;
  return { tries, until: now + (pauses[tries] ?? pauses.at(-1) ?? 0) };
}
