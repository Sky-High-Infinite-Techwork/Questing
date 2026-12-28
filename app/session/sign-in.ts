// Who is signed in on this phone, and which part of the app they belong in. It opens a kept
// sign-in, starts a new one, and ends it when the server says it is over.
import { createSend, type Send } from "../actions/send";
import { type Account, readSaved, type Saved, type Session, writeSaved } from "./phone-store";

export type Place =
  | { at: "opening"; isLoading: boolean }
  /** Signed in or not, we cannot tell yet, so nothing else may open. */
  | { at: "stuck"; why: "store shut" | "no signal" | "failed" }
  | { at: "welcome"; hasEnded: boolean }
  | { at: "onboarding"; firstName: string }
  /** The account is null until its first load. */
  | { at: "home"; account: Account | null };

export interface SignIn {
  /** Sends as whoever is signed in. */
  readonly send: Send;
  readonly getPlace: () => Place;
  /** Calls back after each change. Gives back how to stop. */
  readonly subscribe: (onChange: () => void) => () => void;
  /** Opens the sign-in this phone kept. Also the way to try again. It never rejects. */
  readonly open: () => Promise<void>;
  /** Keeps a new sign-in and moves on. Only someone new has a new name. It never rejects. */
  readonly start: (session: Session, newName: string | null) => Promise<void>;
  /** Forgets whoever is signed in. */
  readonly forget: () => void;
  /** The server saved the onboarding answers. */
  readonly onboarded: () => void;
  /** All set is done, so Home opens. */
  readonly goHome: () => void;
  /** Keeps a fresh account, for Home and for opening with no signal. */
  readonly keepAccount: (account: Account) => void;
}

export function createSignIn(serverUrl: string): SignIn {
  let place: Place = { at: "opening", isLoading: false };
  let session: Session | null = null;
  let account: Account | null = null;
  let lastWrite = Promise.resolve();
  const listeners = new Set<() => void>();

  function show(next: Place) {
    place = next;
    for (const tell of listeners) tell();
  }

  /** One at a time and in order, so a late save cannot bring back someone who was forgotten. */
  function write(saved: Saved | null): Promise<void> {
    lastWrite = lastWrite
      .then(() => writeSaved(saved))
      .catch(() => {
        // The app still works until it closes. After that the person logs in again.
      });
    return lastWrite;
  }

  function leave(hasEnded: boolean) {
    session = null;
    account = null;
    void write(null);
    show({ at: "welcome", hasEnded });
  }

  const send: Send = async (name, input, tap) => {
    const sender = session;
    const sendNow = createSend({
      serverUrl,
      readSessionToken: () => Promise.resolve(sender?.sessionToken ?? null),
    });
    const answer = await sendNow(name, input, tap);
    // Someone else may be signed in by now, and their sign-in has not ended.
    if (!answer.ok && answer.code === "not_signed_in" && sender !== null && sender === session) {
      leave(true);
    }
    return answer;
  };

  function keepAccount(fresh: Account) {
    if (fresh.accountId !== session?.accountId) return;
    account = fresh;
    void write({ session, account });
    if (place.at === "home") show({ at: "home", account });
  }

  /** Only the server's answer that no town is saved opens onboarding. A failed load never does. */
  async function load() {
    const sender = session;
    const answer = await send("loadMyAccount", {});
    if (sender !== session) return;
    if (!answer.ok) {
      show({ at: "stuck", why: answer.code === "no_signal" ? "no signal" : "failed" });
    } else if (answer.data.town === null) {
      show({ at: "onboarding", firstName: answer.data.firstName });
    } else {
      keepAccount(answer.data);
      show({ at: "home", account });
    }
  }

  return {
    send,
    getPlace: () => place,
    subscribe: (onChange) => {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    open: async () => {
      show({ at: "opening", isLoading: false });
      if (session === null) {
        let saved: Saved | null;
        try {
          saved = await readSaved();
        } catch {
          show({ at: "stuck", why: "store shut" });
          return;
        }
        if (saved === null) {
          show({ at: "welcome", hasEnded: false });
          return;
        }
        ({ session, account } = saved);
      }
      if (account !== null) {
        show({ at: "home", account });
        return;
      }
      show({ at: "opening", isLoading: true });
      await load();
    },
    start: async (started, newName) => {
      session = started;
      account = null;
      await write({ session, account });
      if (newName !== null) show({ at: "onboarding", firstName: newName });
      else await load();
    },
    forget: () => {
      leave(false);
    },
    onboarded: () => {
      // Ready before All set closes. If it fails, Home loads the account itself.
      void send("loadMyAccount", {}).then((answer) => {
        if (answer.ok) keepAccount(answer.data);
      });
    },
    goHome: () => {
      show({ at: "home", account });
    },
    keepAccount,
  };
}
