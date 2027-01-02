// Sends what waits on the phone: each thing once, in order, and only ever as the person who made it.
// It belongs to one open store and one sign-in. When either changes, close it and open another.
import type { ActionInput, CommonFailure } from "@questing/shared/action";

import type { ActionName, ContractOf } from "../actions/contracts";
import { createSend, type Send } from "../actions/send";
import {
  deleteUnneeded,
  filesToSend,
  keepAsCopies,
  markSent,
  type PhoneFile,
  tidyFiles,
} from "../files/phone-files";
import { createSendFile } from "../files/send-file";
import { isPhoneFull } from "../store/database";
import type { Store } from "../store/people-store";
import type { QueuedAction } from "./kinds";
import { longer, type Pause } from "./pauses";
import { createSignal } from "./signal";
import { describeThings, firstInLines, isPastLimit, type Waiting } from "./states";
import * as saved from "./things";
import type { AboutAction, Thing } from "./things";

const SECOND = 1000;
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

/** With these, others may go past it. */
const refusedByCheck: ReadonlySet<string> = new Set([
  "words_not_allowed",
  "photo_not_allowed",
  "name_not_allowed",
]);

interface OutboxSetup {
  readonly store: Pick<Store, "accountId" | "folder" | "read" | "write">;
  /** The sign-in of the person the store belongs to. Everything is sent with it, whoever comes next. */
  readonly signIn: { readonly accountId: string; readonly token: string };
  /** Like https://api.example.com, with no slash at the end. */
  readonly serverUrl: string;
  /** Loads these again. Rejects when it couldn't, and then it is asked again later. */
  readonly refresh: (reads: readonly ActionName[], questId: string | null) => Promise<void>;
  /** Sending stopped, because the server ended this sign-in. Lock the store. Nothing was lost. */
  readonly onSignInEnded: () => void;
  /** Sending stopped, because this app is too old. Nothing was lost. */
  readonly onUpdateNeeded: () => void;
}

type SaveResult =
  /**
   * "full" means the phone has no space left. "failed" is also for an input that doesn't say what it
   * is about, such as a message with no chat.
   */
  { ok: true; id: number } | { ok: false; why: "full" | "failed" };

/**
 * Nothing changed unless it says "saved". "too late" means it is on its way, or already went. "no
 * signal" is only for an unchecked one, because the server has to let go of it first.
 */
type ChangeResult = "saved" | "full" | "failed" | "too late" | "no signal";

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
  /** The last try got no answer, and the next one hasn't had one yet. */
  readonly hasNoSignal: () => boolean;
  /**
   * Only for one that never left the phone, was refused, or couldn't be checked. It keeps its place.
   */
  readonly change: <Name extends QueuedAction>(
    id: number,
    action: Name,
    input: ActionInput<ContractOf<Name>>,
  ) => Promise<ChangeResult>;
  /** Takes it back from the server first, if it may have got there. */
  readonly remove: (id: number) => Promise<RemoveResult>;
  /** "Try again" and "Send it". */
  readonly retry: (id: number) => Promise<ChangeResult>;
  /** The person said yes to the check on words and photos, so all that waited for that goes. */
  readonly saidYes: () => Promise<void>;
  /** Something changed for the better, such as the app coming to the front or the network returning. */
  readonly tryNow: () => void;
  /** Nothing is sent or saved after this. An answer still on its way is dropped, and asked for again. */
  readonly close: () => void;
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
  const sendFile = createSendFile({ store, send, serverUrl });
  const signal = createSignal(serverUrl);
  const listeners = new Set<() => void>();

  await tidyFiles(store).catch(() => null); // The next start tidies them.
  let things = await saved.readThings(store);
  /** Things something is being done about, each until it is over. */
  const busy = new Map<number, Promise<unknown>>();
  const onTheirWay = new Set<number>();
  /** Things whose photos are going now, each with how to stop that. */
  const sendingFiles = new Map<number, AbortController>();
  const pausedThings = new Map<number, Pause>();
  let noSignal: Pause | null = null;
  let slowDownUntil = 0;
  /** How often the person said yes to the check while this was open. */
  let yeses = 0;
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

  async function reload(finished?: number): Promise<void> {
    // If this fails, the old list is still right enough: each step checks the row before it acts.
    things = await saved.readThings(store).catch(() => things);
    // Only now, so nobody sees one that just left as one that never did.
    if (finished !== undefined) onTheirWay.delete(finished);
    show();
  }

  /** What was just saved about one thing, without reading them all again. */
  function note(id: number, news: Partial<Thing>): void {
    things = things.map((one) => (one.id === id ? { ...one, ...news } : one));
  }

  function stop(): void {
    onTheirWay.clear();
    show();
    isStopped = true;
    clearTimeout(timer);
    sendingFiles.forEach((stopping) => {
      stopping.abort();
    });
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
    const limits = things
      .filter(({ stage }) => stage === "new" || stage === "unchecked")
      .map(({ askAt }) => askAt);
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
      await reload(id);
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

  async function sendThing(before: Thing): Promise<void> {
    if (!(await hasSignal()) || isOver()) return;
    const thing = await withFilesSent(before);
    if (!thing || isOver()) return;
    if (thing.stage !== "new" && isPastLimit(thing, Date.now())) {
      const wasRefused = await stopLateOne(thing);
      if (!wasRefused) return;
    }
    // Saved first, so if the app dies on the way it knows this may have gone through.
    if (!(await saved.markSent(store, thing)) || isOver()) return;
    note(thing.id, { stage: "sent", mayHaveRun: thing.mayHaveRun || thing.stage === "sent" });
    onTheirWay.add(thing.id);
    show();
    const { requestId, happenedAt } = thing;
    const yesesBefore = yeses;
    // The types checked the input when it was saved. It goes out exactly as it was.
    const input = thing.input as ActionInput<ContractOf<QueuedAction>>;
    const answer = await send(thing.action, input, { requestId, happenedAt });
    if (isOver()) return;
    const isPutBack = !answer.ok && didNothing.has(answer.code);
    if (isPutBack) {
      await saved.putBack(store, thing);
      note(thing.id, { stage: thing.stage, mayHaveRun: thing.mayHaveRun });
      onTheirWay.delete(thing.id);
    }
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
      case "not_checked_yet":
        pause(thing);
        await saved.markUnchecked(store, thing, "not_checked");
        return;
      case "check_not_agreed":
        // A yes that came while this was on its way still counts.
        await saved.markUnchecked(store, thing, yeses > yesesBefore ? "not_checked" : "no_yes");
        return;
      case "file_missing":
        if (await saved.sendFilesAgain(store, thing)) return;
        break;
    }
    await saved.markRefused(store, thing, answer.message, refusedByCheck.has(answer.code));
  }

  /**
   * The thing with the server's names for its photos, once they are all there. Until then it hasn't
   * left the phone, and the person can still change it. Null when it can't go now.
   */
  async function withFilesSent(thing: Thing): Promise<Thing | null> {
    const files = await filesToSend(store, thing.input);
    if (files.length === 0) return thing;
    const stopping = new AbortController();
    sendingFiles.set(thing.id, stopping);
    try {
      let input = JSON.stringify(thing.input);
      for (const file of files) {
        const fileId = file.fileId ?? (await fileSent(thing, file, stopping.signal));
        if (fileId === null || isOver()) return null;
        input = input.replaceAll(file.id, fileId);
      }
      const named: Thing = { ...thing, input: JSON.parse(input) as unknown, errors: 0 };
      // It can take a while. The person may have changed it, or it may have to ask first by now.
      const isSame = await saved.nameFiles(store, thing, named.input);
      return isSame && canGo(named, Date.now()) ? named : null;
    } finally {
      sendingFiles.delete(thing.id);
    }
  }

  /** The server's name for it. Null when it isn't there yet, or can't be sent. */
  async function fileSent(
    thing: Thing,
    file: PhoneFile,
    stop: AbortSignal,
  ): Promise<string | null> {
    const sent = await sendFile(file, thing.questId, stop);
    if (isOver()) return null;
    if (sent.ok) {
      await markSent(store, file.id, sent.fileId);
      return sent.fileId;
    }
    if (sent.why === "stopped") {
      signal.lost(); // The next try asks our server first, so with no signal nothing starts.
      pause(thing);
      return null;
    }
    if (sent.why === "refused") {
      await saved.markRefused(store, thing, sent.message);
      return null;
    }
    const { code, message } = sent.answer;
    noteAnswer(sent.answer);
    if (code === "server_error" || code === "provider_unavailable" || code === "still_running") {
      pause(thing);
      await saved.countErrors(store, thing, thing.errors + 1);
    } else if (code !== "no_signal" && !didNothing.has(code)) {
      await saved.markRefused(store, thing, message);
    }
    return null;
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
    await keepAsCopies(store, thing.input);
    if (thing.refreshes.length > 0) await refresh(thing.refreshes, thing.questId);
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
    await letFilesGo(thing);
    await reload();
    tryNow();
    return "saved";
  }

  /** The person changed or removed it, so photos that only it used stop, and go from the phone. */
  async function letFilesGo(thing: Thing): Promise<void> {
    sendingFiles.get(thing.id)?.abort();
    await deleteUnneeded(store, thing.input).catch(() => null); // A later start tidies them.
  }

  async function change(id: number, action: QueuedAction, input: unknown): Promise<ChangeResult> {
    // Asked first, because the server lets go of the old one before the new one is saved.
    if (!saved.canKeep(action, input)) return "failed";
    const find = () => things.find((one) => one.id === id && one.action === action);
    // One that waits for the check may be on its way again.
    while (find()?.stopped && busy.has(id)) await busy.get(id)?.catch(() => null);
    const thing = find();
    if (thing?.stage !== "unchecked") {
      return edit(thing, (one) => saved.changeInput(store, one, input));
    }
    // Busy until the new words are saved, so the old ones can't go in between.
    return whileBusy(id, async () => {
      const answer = await letGoOf(thing).catch(() => "failed" as const);
      if (answer !== "let go") return answer;
      pausedThings.delete(id);
      return edit(thing, (one) => saved.changeUnchecked(store, one, input));
    });
  }

  async function retry(id: number): Promise<ChangeResult> {
    const thing = things.find((one) => one.id === id);
    if (thing?.stopped === "no_yes" && thing.stage === "unchecked") {
      return edit(thing, (one) => saved.checkAgain(store, one));
    }
    if (thing?.stage !== "sent" && thing?.stage !== "unchecked") {
      return edit(thing, (one) => saved.startAgain(store, one));
    }
    tryNow(); // It may have gone through, so it keeps its request id.
    return "saved";
  }

  async function saidYes(): Promise<void> {
    yeses += 1;
    await saved.checkAllAgain(store).catch(() => null); // Each can still be tried by itself.
    await reload();
    tryNow();
  }

  async function remove(id: number): Promise<RemoveResult> {
    sendingFiles.get(id)?.abort();
    while (busy.has(id)) await busy.get(id)?.catch(() => null);
    const thing = things.find((one) => one.id === id);
    if (!thing || thing.stage === "done") return "too late";
    try {
      if (thing.stage === "sent" || thing.stage === "unchecked")
        return await whileBusy(id, () => removeSent(thing));
      const isGone = await saved.deleteUnsent(store, thing);
      if (isGone) await letFilesGo(thing);
      await reload();
      go();
      return isGone ? "removed" : "failed";
    } catch {
      return "failed";
    }
  }

  /** "let go" means the server never ran it, and never will. */
  async function letGoOf(thing: Thing): Promise<"let go" | "too late" | "no signal" | "failed"> {
    if (!(await hasSignal())) return "no signal";
    const outcome = await takeBack(thing);
    if (outcome === null) return noSignal ? "no signal" : "failed";
    if (outcome !== "already_done") return "let go";
    await saved.markDone(store, thing);
    return "too late";
  }

  async function removeSent(thing: Thing): Promise<RemoveResult> {
    const answer = await letGoOf(thing);
    if (answer !== "let go") return answer;
    await saved.deleteAnswered(store, thing);
    await letFilesGo(thing);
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
    hasNoSignal: () => noSignal !== null,
    subscribe: (onChange) => {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    change,
    remove,
    retry,
    saidYes,
    tryNow,
    close: stop,
  };
}

function canGo(thing: Thing, now: number): boolean {
  if (thing.stage === "new") return !isPastLimit(thing, now);
  // Past its limit it goes only to be taken back.
  if (thing.stage === "unchecked") return thing.stopped !== "no_yes" || isPastLimit(thing, now);
  return thing.stage !== "refused";
}
