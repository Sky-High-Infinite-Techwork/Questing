// Shows photos, one person's at a time: the copy on this phone first, or else one from the private
// store. It belongs to one open store and one sign-in. When either changes, close it and open another.
import type { CommonFailure } from "@questing/shared/action";
import { File } from "expo-file-system";

import { createSend } from "../actions/send";
import type { Store } from "../store/people-store";
import {
  addCopy,
  deleteDenied,
  findFile,
  isNearlyFull,
  makeFolder,
  markOpened,
  onDisk,
  type PhoneFile,
} from "./phone-files";
import { checkedLink, transfer } from "./private-link";

export type OpenedFile =
  /** Looking on the phone, for a moment. Show nothing yet, so a loading shape doesn't flash. */
  | { status: "opening" }
  | { status: "loading" }
  /** `uri` is the copy on this phone, for an image's source. */
  | { status: "ready"; uri: string }
  | { status: "failed"; why: "noSignal" | "failed" }
  /** It isn't there, or this person may no longer see it. No copy is left on the phone. */
  | { status: "gone" };

interface FilesSetup {
  readonly store: Pick<Store, "accountId" | "folder" | "read" | "write">;
  /** The sign-in of the person the store belongs to. */
  readonly signIn: { readonly accountId: string; readonly token: string };
  /** Like https://api.example.com, with no slash at the end. */
  readonly serverUrl: string;
  /** The server ended this sign-in, so nothing loads any more. Lock the store. */
  readonly onSignInEnded: () => void;
  /** This app is too old, so nothing loads any more. */
  readonly onUpdateNeeded: () => void;
}

/** An id is the server's fileId, or the name a photo that waits to be sent has on this phone. */
export interface Files {
  /** What to show now. The same object until something changes. */
  readonly look: (id: string) => OpenedFile;
  /** Calls back after each change. Returns how to stop. */
  readonly watch: (id: string, onChange: () => void) => () => void;
  /** Two at the same time are one. Never rejects. */
  readonly load: (id: string) => Promise<void>;
  /** Nothing is shown, asked or saved after this. */
  readonly close: () => void;
}

interface Entry {
  readonly id: string;
  readonly watchers: Set<() => void>;
  shown: OpenedFile;
  loading: Promise<void> | null;
  /** The copy that was last found on this phone. */
  found: Pick<PhoneFile, "id" | "fileId" | "isWaiting"> | null;
}

const opening = { status: "opening" } as const;
const gone: ReadonlySet<string> = new Set<CommonFailure>(["not_found", "not_allowed"]);

export function openFiles({
  store,
  signIn,
  serverUrl,
  onSignInEnded,
  onUpdateNeeded,
}: FilesSetup): Files {
  if (signIn.accountId !== store.accountId) {
    throw new Error("The sign-in and the store must belong to the same person.");
  }
  const send = createSend({ serverUrl, readSessionToken: () => Promise.resolve(signIn.token) });
  const entries = new Map<string, Entry>();
  const closing = new AbortController();
  /** Asked again after every wait, because it can change during one. */
  const isOver = () => closing.signal.aborted;

  function show(entry: Entry, next: OpenedFile): void {
    if (isOver()) return;
    entry.shown = next;
    entry.watchers.forEach((onChange) => {
      onChange();
    });
  }

  function entryOf(id: string): Entry {
    const known = entries.get(id);
    if (known) return known;
    const entry: Entry = { id, watchers: new Set(), shown: opening, loading: null, found: null };
    entries.set(id, entry);
    return entry;
  }

  function letGo(entry: Entry): void {
    if (entry.watchers.size === 0 && !entry.loading) entries.delete(entry.id);
  }

  async function load(entry: Entry): Promise<void> {
    // When the phone can't read, a copy that already shows must still be asked about.
    const file = await findFile(store, entry.id).catch((error: unknown) => {
      if (entry.found) return entry.found;
      throw error;
    });
    if (isOver()) return;
    entry.found = file;
    if (file) {
      if (entry.shown.status !== "ready") {
        show(entry, { status: "ready", uri: onDisk(store, file.id).uri });
        // It only decides which copy goes first when room runs out, so the server is asked without it.
        await markOpened(store, file.id).catch(() => null);
        if (isOver()) return;
      }
      if (file.isWaiting || file.fileId === null) return;
    } else if (entry.shown.status !== "failed" || entry.shown.why === "failed") {
      // With no signal the app tries again by itself, so that stays until there is an answer.
      show(entry, { status: "loading" });
    }

    // Asked each time, a copy that shows already too, because this person may have lost the right to it.
    const fileId = file?.fileId ?? entry.id;
    const answer = await send("openFile", { fileId });
    if (isOver()) return;
    if (answer.ok) {
      if (!file) await loadCopy(entry, fileId, answer.data.openUrl);
      return;
    }
    if (gone.has(answer.code)) {
      show(entry, { status: "gone" });
      entry.found = null;
      // A row that can't go now goes at the next start. Its photo is off the phone already.
      if (file) await deleteDenied(store, file.id).catch(() => null);
      return;
    }
    // A copy stays on screen. The server didn't say no.
    if (!file) {
      const why = answer.code === "no_signal" ? "noSignal" : "failed";
      show(entry, { status: "failed", why });
    }
    if (answer.code === "not_signed_in" || answer.code === "update_needed") {
      closing.abort();
      (answer.code === "not_signed_in" ? onSignInEnded : onUpdateNeeded)();
    }
  }

  async function loadCopy(entry: Entry, fileId: string, link: string): Promise<void> {
    const from = checkedLink(link, serverUrl);
    if (from === null) {
      show(entry, { status: "failed", why: "failed" });
      return;
    }
    makeFolder(store);
    const to = onDisk(store, fileId);
    const loaded = await transfer(
      // One that stopped halfway may have left a piece behind, and this writes over it.
      (options) => File.downloadFileAsync(from, to, { ...options, idempotent: true }),
      closing.signal,
    );
    if (isOver()) return;
    if (!loaded) {
      show(entry, { status: "failed", why: isNearlyFull() ? "failed" : "noSignal" });
      return;
    }
    await addCopy(store, fileId);
    entry.found = { id: fileId, fileId, isWaiting: false };
    show(entry, { status: "ready", uri: to.uri });
  }

  return {
    look: (id) => entries.get(id)?.shown ?? opening,

    watch: (id, onChange) => {
      const entry = entryOf(id);
      entry.watchers.add(onChange);
      return () => {
        entry.watchers.delete(onChange);
        letGo(entry);
      };
    },

    load: async (id) => {
      if (isOver()) return;
      const entry = entryOf(id);
      entry.loading ??= load(entry)
        // The phone couldn't read or save. What is on screen stays.
        .catch(() => {
          if (entry.shown.status !== "ready") show(entry, { status: "failed", why: "failed" });
        })
        .finally(() => {
          entry.loading = null;
          letGo(entry);
        });
      await entry.loading;
    },

    close: () => {
      closing.abort();
    },
  };
}
