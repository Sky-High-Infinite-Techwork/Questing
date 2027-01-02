// Who is signed in on this phone, and which part of the app they belong in. It opens a kept
// sign-in, starts a new one, and ends it when the server says it is over.
import { createSend, type Send } from "../actions/send";
import { endLater, keepEndKey } from "../store/end-keys";
import { type Account, readSaved, type Session, type Started, writeSaved } from "./phone-store";

export type Place =
  | { at: "opening"; isLoading: boolean }
  /** Signed in or not, we cannot tell yet, so nothing else may open. */
  | { at: "stuck"; why: "store shut" | "no signal" | "failed" }
  /** The phone didn't save the new sign-in, or didn't delete the last one. Nobody gets in until it does. */
  | { at: "stuck"; why: "not saved" | "not closed" }
  /** The server doesn't answer an app this old. Only a newer app gets further. */
  | { at: "update needed"; isSignedIn: boolean }
  | { at: "welcome"; hasEnded: boolean }
  | { at: "onboarding"; firstName: string }
  /** The account is null until its first load. The session is the same object for as long as this sign-in lasts. */
  | { at: "home"; session: Session; account: Account | null };

export interface SignIn {
  /** Sends as whoever is signed in. */
  readonly send: Send;
  readonly getPlace: () => Place;
  /** Calls back after each change. Gives back how to stop. */
  readonly subscribe: (onChange: () => void) => () => void;
  /** Opens the sign-in this phone kept. It never rejects. */
  readonly open: () => Promise<void>;
  /** Does what didn't work once more. For a person who is stuck. It never rejects. */
  readonly tryAgain: () => Promise<void>;
  /** Keeps a new sign-in, and moves on once the phone has it. Only someone new has a new name. It never rejects. */
  readonly start: (started: Started, newName: string | null) => Promise<void>;
  /**
   * Signs out, with or without a signal, and deletes what they saved here. False when the phone
   * couldn't, and then nothing changed. Send what waits first: see `sendBeforeSignOut`.
   */
  readonly signOut: () => Promise<boolean>;
  /** Forgets whoever is signed in. The welcome opens once the phone has too. */
  readonly forget: () => void;
  /** The server ended this sign-in. Nothing happens when it isn't the one in use any more. */
  readonly end: (ended: Session) => void;
  /** The server saved the onboarding answers. */
  readonly onboarded: () => void;
  /** All set is done, so Home opens. */
  readonly goHome: () => void;
  /** Keeps a fresh account, for Home and for opening with no signal. */
  readonly keepAccount: (account: Account) => void;
}

interface SignInSetup {
  readonly serverUrl: string;
  /** Called once, as soon as the phone says who is signed in, or that no one is. */
  readonly onKnown: (accountId: string | null) => void;
  /** Deletes all that this person saved on the phone. */
  readonly wipe: (accountId: string) => Promise<void>;
  /** A sign-in is over here, and its end key waits for the server. */
  readonly onSignedOut: () => void;
}

export function createSignIn({ serverUrl, onKnown, wipe, onSignedOut }: SignInSetup): SignIn {
  let place: Place = { at: "opening", isLoading: false };
  let session: Session | null = null;
  let account: Account | null = null;
  let lastWrite = Promise.resolve(true);
  let isKnown = false;
  /** While the phone notes that someone signs out. Two taps are one. */
  let signingOut: Promise<boolean> | null = null;
  /** What `tryAgain` does. Null while it is being done, so two taps are one. */
  let again: (() => Promise<void>) | null = null;
  const listeners = new Set<() => void>();

  function show(next: Place) {
    place = next;
    for (const tell of listeners) tell();
  }

  function stick(why: Extract<Place, { at: "stuck" }>["why"], retry: () => Promise<void>) {
    again = retry;
    show({ at: "stuck", why });
  }

  function know(accountId: string | null) {
    if (isKnown) return;
    isKnown = true;
    onKnown(accountId);
  }

  /**
   * One at a time and in order, so a late save cannot bring back someone who was forgotten. Gives
   * whether the phone did it.
   */
  function write(saved: Parameters<typeof writeSaved>[0]): Promise<boolean> {
    lastWrite = lastWrite
      .then(() => writeSaved(saved))
      .then(
        () => true,
        () => false,
      );
    return lastWrite;
  }

  /** Whoever is signed in is out at once. The welcome waits until the phone has forgotten them. */
  function leave(hasEnded: boolean) {
    letGo();
    if (!signingOut) void forgetSaved(hasEnded); // Signing out goes on, and deletes more.
  }

  function letGo() {
    session = null;
    account = null;
    again = null; // A late tap on Try again must not bring them back.
    show({ at: "opening", isLoading: false });
  }

  async function forgetSaved(hasEnded: boolean) {
    if (await write(null)) {
      know(null);
      show({ at: "welcome", hasEnded });
    } else stick("not closed", () => forgetSaved(hasEnded));
  }

  /** For when the phone didn't say who is here. Someone may be half way out, and that must be finished. */
  async function forgetWhoever() {
    const saved = await readSaved().catch(() => null);
    if (saved && "leaving" in saved) await finishSignOut(saved.leaving);
    else await forgetSaved(false);
  }

  function signOut(): Promise<boolean> {
    signingOut ??= noteSignOut().finally(() => {
      signingOut = null;
    });
    return signingOut;
  }

  /** The note comes first, so the next start finishes this if the app stops half way. */
  async function noteSignOut(): Promise<boolean> {
    if (session === null) return true;
    const leaver = session;
    const isNoted = await write({ leaving: leaver.accountId });
    if (!isNoted && session === leaver) return false;
    letGo();
    void finishSignOut(leaver.accountId);
    return true;
  }

  async function finishSignOut(accountId: string) {
    try {
      await endLater();
      await wipe(accountId);
      await writeSaved(null);
    } catch {
      stick("not closed", () => finishSignOut(accountId));
      return;
    }
    onSignedOut();
    know(null);
    show({ at: "welcome", hasEnded: false });
  }

  async function start(started: Started, newName: string | null) {
    const { endKey, ...mine } = started;
    // The key first. One without a sign-in only gets ended, and a sign-in without one never could be.
    const isKeyKept = await (endKey === undefined ? endLater() : keepEndKey(endKey)).then(
      () => true,
      () => false,
    );
    if (!isKeyKept || !(await write({ session: mine, account: null }))) {
      stick("not saved", () => start(started, newName));
      return;
    }
    session = mine;
    account = null;
    if (newName !== null) {
      show({ at: "onboarding", firstName: newName });
      return;
    }
    if (place.at === "stuck") show({ at: "opening", isLoading: true });
    await load();
  }

  const send: Send = async (name, input, tap) => {
    const sender = session;
    const sendNow = createSend({
      serverUrl,
      readSessionToken: () => Promise.resolve(sender?.sessionToken ?? null),
    });
    const answer = await sendNow(name, input, tap);
    // Someone else may be signed in by now, and their sign-in has not ended.
    if (!answer.ok && sender === session) {
      if (answer.code === "not_signed_in" && sender !== null) leave(true);
      if (answer.code === "update_needed") {
        again = null;
        show({ at: "update needed", isSignedIn: sender !== null });
      }
    }
    return answer;
  };

  function keepAccount(fresh: Account) {
    if (session === null || fresh.accountId !== session.accountId) return;
    account = fresh;
    // If it fails, the phone still has the same person. It must not undo a sign-out.
    if (!signingOut) void write({ session, account });
    if (place.at === "home") show({ at: "home", session, account });
  }

  /** Only the server's answer that no town is saved opens onboarding. A failed load never does. */
  async function load() {
    const sender = session;
    const answer = await send("loadMyAccount", {});
    if (sender === null || sender !== session) return;
    if (!answer.ok) {
      if (answer.code === "update_needed") return; // Its own screen shows already.
      stick(answer.code === "no_signal" ? "no signal" : "failed", open);
    } else if (answer.data.town === null) {
      show({ at: "onboarding", firstName: answer.data.firstName });
    } else {
      keepAccount(answer.data);
      show({ at: "home", session, account });
    }
  }

  async function open() {
    const reading: Place = { at: "opening", isLoading: false };
    show(reading);
    if (session === null) {
      let saved: Awaited<ReturnType<typeof readSaved>>;
      try {
        saved = await readSaved();
      } catch {
        if (place === reading) stick("store shut", open);
        return;
      }
      if (place !== reading) return; // They chose to log in again meanwhile.
      if (saved && "leaving" in saved) {
        await finishSignOut(saved.leaving);
        return;
      }
      know(saved?.session.accountId ?? null);
      if (saved === null) {
        show({ at: "welcome", hasEnded: false });
        return;
      }
      ({ session, account } = saved);
    }
    if (account !== null) {
      show({ at: "home", session, account });
      return;
    }
    show({ at: "opening", isLoading: true });
    await load();
  }

  return {
    send,
    getPlace: () => place,
    subscribe: (onChange) => {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    open,
    tryAgain: async () => {
      const retry = again;
      again = null;
      await retry?.();
    },
    start,
    signOut,
    forget: () => {
      if (session !== null) leave(false);
      else {
        letGo();
        void forgetWhoever();
      }
    },
    end: (ended) => {
      if (ended === session) leave(true);
    },
    onboarded: () => {
      // Ready before All set closes. If it fails, Home loads the account itself.
      void send("loadMyAccount", {}).then((answer) => {
        if (answer.ok) keepAccount(answer.data);
      });
    },
    goHome: () => {
      if (session !== null) show({ at: "home", session, account });
    },
    keepAccount,
  };
}
