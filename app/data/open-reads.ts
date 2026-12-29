// Loads what screens show, one person's answers at a time: what the phone saved first, then the
// server's. It belongs to one open store and one sign-in. When either changes, close it and open
// another.
import type { ActionInput, CommonFailure } from "@questing/shared/action";

import type { ActionName, ContractOf } from "../actions/contracts";
import { createSend } from "../actions/send";
import type { Store } from "../store/people-store";
import {
  forgetAnswer,
  forgetOldAnswers,
  markOpened,
  readAnswer,
  saveAnswer,
  savedInputs,
} from "./answers";

export type Read<Data> =
  /** Looking on the phone, for a moment. Show nothing yet, so a loading shape doesn't flash. */
  | { status: "opening" }
  /** Nothing is saved, and the first answer is on its way. */
  | { status: "loading" }
  | {
      status: "ready";
      data: Data;
      /** Missing when the phone couldn't save it, or never saves this read. */
      savedAt?: Date;
      /** How the refresh is going, for StatusLine. Null while all is well. */
      update: "updating" | "noSignal" | "failed" | null;
    }
  /** The first load didn't work, and nothing is saved. */
  | { status: "failed"; why: "noSignal" | "failed" }
  /** It isn't there, or this person may no longer see it. Nothing of it is left on the phone. */
  | { status: "gone"; message: string };

interface ReadsSetup {
  readonly store: Pick<Store, "accountId" | "read" | "write">;
  /** The sign-in of the person the store belongs to. Everything is asked with it, whoever comes next. */
  readonly signIn: { readonly accountId: string; readonly token: string };
  /** Like https://api.example.com, with no slash at the end. */
  readonly serverUrl: string;
  /** The server ended this sign-in, so nothing loads any more. Lock the store. */
  readonly onSignInEnded: () => void;
  /** This app is too old, so nothing loads any more. */
  readonly onUpdateNeeded: () => void;
}

/** An input is always the text that `inputText` gives. */
export interface Reads {
  /** What to show now. The same object until something changes. */
  readonly look: (name: ActionName, input: string) => Read<unknown>;
  /** Calls back after each change. Returns how to stop. */
  readonly watch: (name: ActionName, input: string, onChange: () => void) => () => void;
  /** Asks the server. Two at the same time are one. Never rejects. */
  readonly load: (name: ActionName, input: string) => Promise<void>;
  /**
   * Loads these again after something changed, on screen or only saved. With a quest id, it leaves out
   * answers about other quests. Rejects when it couldn't, and then ask again later.
   */
  readonly refresh: (names: readonly ActionName[], questId?: string | null) => Promise<void>;
  /** Nothing is shown, asked or saved after this. An answer still on its way is dropped. */
  readonly close: () => void;
}

interface Entry {
  readonly name: ActionName;
  readonly input: string;
  readonly watchers: Set<() => void>;
  /** Zero while no screen has opened it. */
  openedAt: number;
  shown: Read<unknown>;
  /** Over once what the phone had is on screen. */
  opening: Promise<void>;
  /** Gives false when it must be asked again later. */
  loading: Promise<boolean> | null;
}

const opening = { status: "opening" } as const;

/** The server gave no answer about this read, so another try may work. */
const mayWorkLater: ReadonlySet<string> = new Set<CommonFailure | "no_signal">([
  "no_signal",
  "server_error",
  "too_many_tries",
  "still_running",
]);

export function openReads({
  store,
  signIn,
  serverUrl,
  onSignInEnded,
  onUpdateNeeded,
}: ReadsSetup): Reads {
  if (signIn.accountId !== store.accountId) {
    throw new Error("The sign-in and the store must belong to the same person.");
  }
  const send = createSend({ serverUrl, readSessionToken: () => Promise.resolve(signIn.token) });
  const entries = new Map<string, Entry>();
  let isClosed = false;
  /** Asked again after every wait, because it can change during one. */
  const isOver = () => isClosed;
  void forgetOldAnswers(store);

  const keyOf = (name: ActionName, input: string) => `${name} ${input}`;

  function show(entry: Entry, next: Read<unknown>): void {
    if (isOver() || entry.shown === next) return;
    entry.shown = next;
    entry.watchers.forEach((onChange) => {
      onChange();
    });
  }

  function entryOf(name: ActionName, input: string): Entry {
    const known = entries.get(keyOf(name, input));
    if (known) return known;
    const entry: Entry = {
      name,
      input,
      watchers: new Set(),
      openedAt: 0,
      shown: opening,
      opening: Promise.resolve(),
      loading: null,
    };
    entry.opening = showSaved(entry);
    entries.set(keyOf(name, input), entry);
    return entry;
  }

  async function showSaved(entry: Entry): Promise<void> {
    // A phone that can't read what it saved can still ask the server.
    const saved = await readAnswer(store, entry).catch(() => null);
    show(entry, saved ? { status: "ready", ...saved, update: null } : { status: "loading" });
  }

  /** What no screen shows is on the phone or nowhere. */
  function letGo(entry: Entry): void {
    if (entry.watchers.size === 0 && !entry.loading) entries.delete(keyOf(entry.name, entry.input));
  }

  function load(entry: Entry): Promise<boolean> {
    entry.loading ??= ask(entry).finally(() => {
      entry.loading = null;
      letGo(entry);
    });
    return entry.loading;
  }

  async function ask(entry: Entry): Promise<boolean> {
    await entry.opening;
    if (isOver()) return false;
    show(entry, whileAsking(entry.shown));
    const input = JSON.parse(entry.input) as ActionInput<ContractOf<ActionName>>;
    const answer = await send(entry.name, input);
    if (isOver()) return false;

    if (answer.ok) {
      const { data } = answer;
      const savedAt = new Date();
      const isSaved = await saveAnswer(store, entry, { data, savedAt, openedAt: entry.openedAt });
      show(entry, { status: "ready", data, ...(isSaved && { savedAt }), update: null });
      return true;
    }
    const { code, message } = answer;
    if (code === "not_found" || code === "not_allowed") {
      show(entry, { status: "gone", message });
      return forgetAnswer(store, entry);
    }
    show(entry, afterFailure(entry.shown, code === "no_signal" ? "noSignal" : "failed"));
    if (code === "not_signed_in" || code === "update_needed") {
      isClosed = true;
      (code === "not_signed_in" ? onSignInEnded : onUpdateNeeded)();
      return false;
    }
    return !mayWorkLater.has(code);
  }

  async function refreshOne(name: ActionName, questId: string | null): Promise<void> {
    const onScreen = [...entries.values()].filter((entry) => entry.name === name);
    const inputs = new Set([
      ...onScreen.map(({ input }) => input),
      ...(await savedInputs(store, name)),
    ]);
    for (const input of inputs) {
      if (isAboutAnother(input, questId)) continue;
      // One on its way may have been asked before the change.
      await entries.get(keyOf(name, input))?.loading;
      if (!(await load(entryOf(name, input)))) throw new Error(`Couldn't load ${name} again.`);
    }
  }

  return {
    look: (name, input) => entries.get(keyOf(name, input))?.shown ?? opening,

    watch: (name, input, onChange) => {
      const entry = entryOf(name, input);
      entry.watchers.add(onChange);
      entry.openedAt = Date.now();
      void markOpened(store, entry);
      return () => {
        entry.watchers.delete(onChange);
        letGo(entry);
      };
    },

    load: async (name, input) => {
      if (!isOver()) await load(entryOf(name, input));
    },

    refresh: async (names, questId = null) => {
      for (const name of names) await refreshOne(name, questId);
    },

    close: () => {
      isClosed = true;
    },
  };
}

/** With no signal the app tries again by itself, so that line stays until there is an answer. */
function whileAsking(shown: Read<unknown>): Read<unknown> {
  if (shown.status === "ready" && shown.update !== "noSignal") {
    return { ...shown, update: "updating" };
  }
  return shown.status === "failed" && shown.why === "failed" ? { status: "loading" } : shown;
}

/** What was on screen stays there. */
function afterFailure(shown: Read<unknown>, why: "noSignal" | "failed"): Read<unknown> {
  if (shown.status === "gone") return shown;
  return shown.status === "ready" ? { ...shown, update: why } : { status: "failed", why };
}

function isAboutAnother(input: string, questId: string | null): boolean {
  const { questId: asked } = JSON.parse(input) as { questId?: unknown };
  return questId !== null && asked !== undefined && asked !== questId;
}
