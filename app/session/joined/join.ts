// Opens everything the phone keeps for one signed-in person, and closes it again: their store, saved
// answers, outbox, files, and a way to send as them. It belongs to one sign-in and never to the next.
import { createSend, type Send } from "../../actions/send";
import { openReads, type Reads } from "../../data/open-reads";
import { type Files, openFiles } from "../../files/open-files";
import { openOutbox, type Outbox } from "../../outbox/outbox";
import type { PeopleStore, Store } from "../../store/people-store";
import type { Session } from "../phone-store";

interface Things {
  readonly store: Store;
  readonly reads: Reads;
  readonly outbox: Outbox;
  readonly files: Files;
  /** Sends as this person, and as nobody once their sign-in is over. */
  readonly send: Send;
  /** How many things were deleted unsent while they were signed out too long. */
  readonly neverSent: number;
}

type Joined =
  | { at: "opening" }
  | { at: "open"; things: Things }
  | { at: "update needed" | "older app" }
  /** `times` it didn't open, so each time the screen can begin again from its start. */
  | { at: "cannot open"; times: number };

interface JoinSetup {
  readonly people: Pick<PeopleStore, "open" | "lock" | "wipe" | "toldThem">;
  readonly session: Session;
  /** Like https://api.example.com, with no slash at the end. */
  readonly serverUrl: string;
  /** False from the moment this sign-in is over, even while its screens are still going away. */
  readonly isCurrent: () => boolean;
  /** The server ended this sign-in. */
  readonly onSignInEnded: () => void;
}

export interface Join {
  readonly look: () => Joined;
  /** Calls back after each change. Returns how to stop. */
  readonly watch: (onChange: () => void) => () => void;
  /** Opens all of it, or none of it. Also the way to try again. It never rejects. */
  readonly open: () => Promise<void>;
  /** Deletes everything this person saved here, then opens a new store. It never rejects. */
  readonly startFresh: () => Promise<void>;
  /** They have read how many things never sent, so it isn't said again. It never rejects. */
  readonly toldNeverSent: () => Promise<void>;
  /** Call it once their screens are gone. Closes and locks everything, and deletes nothing. */
  readonly close: () => void;
}

const notSignedIn = {
  ok: false,
  code: "not_signed_in",
  message: "Please sign in and try again.",
} as const;

export function createJoin({
  people,
  session,
  serverUrl,
  isCurrent,
  onSignInEnded,
}: JoinSetup): Join {
  const { accountId, sessionToken: token } = session;
  const watchers = new Set<() => void>();
  let shown: Joined = { at: "opening" };
  /** The opening that counts now. A new one, or `close`, ends the one before. */
  let turn = {};
  let timesShut = 0;
  /** What is open, each with how to close it. The last one opened closes first. */
  let closers: (() => void)[] = [];

  function show(next: Joined): void {
    shown = next;
    watchers.forEach((onChange) => {
      onChange();
    });
  }

  function showShut(): void {
    timesShut += 1;
    show({ at: "cannot open", times: timesShut });
  }

  /** Gives how to ask, after every wait, whether something else has started or this sign-in is over. */
  function startTurn(): () => boolean {
    const mine = {};
    turn = mine;
    show({ at: "opening" });
    return () => turn !== mine || !isCurrent();
  }

  /** The lock waits its turn behind a store that is still opening, so that one is closed too. */
  function closeAll(): Promise<void> {
    closers.reverse().forEach((close) => {
      close();
    });
    closers = [];
    return people.lock();
  }

  async function openThings(
    { store, neverSent }: { store: Store; neverSent: number },
    isOver: () => boolean,
  ): Promise<Things | null> {
    const onUpdateNeeded = () => {
      if (!isOver()) show({ at: "update needed" });
    };
    const setup = {
      store,
      signIn: { accountId, token },
      serverUrl,
      onSignInEnded,
      onUpdateNeeded,
    };
    const reads = openReads(setup);
    closers.push(reads.close);
    const outbox = await openOutbox({ ...setup, refresh: reads.refresh });
    if (isOver()) {
      outbox.close();
      return null;
    }
    closers.push(outbox.close);
    const files = openFiles(setup);
    closers.push(files.close);

    const sendNow = createSend({ serverUrl, readSessionToken: () => Promise.resolve(token) });
    const send: Send = async (name, input, tap) => {
      if (isOver()) return notSignedIn;
      const answer = await sendNow(name, input, tap);
      if (!answer.ok && answer.code === "not_signed_in") onSignInEnded();
      if (!answer.ok && answer.code === "update_needed") onUpdateNeeded();
      return answer;
    };
    return { store, reads, outbox, files, send, neverSent };
  }

  async function open(): Promise<void> {
    const isOver = startTurn();
    const opened = await people.open(accountId);
    if (isOver()) return; // Whatever ended it also locks what just opened.
    if (!opened.ok) {
      if (opened.why === "older app") show({ at: "older app" });
      else showShut();
      return;
    }
    try {
      const things = await openThings(opened, isOver);
      // The server may have said already that the app is too old.
      if (things && shown.at === "opening") show({ at: "open", things });
    } catch {
      if (isOver()) return;
      await closeAll();
      if (!isOver() && shown.at === "opening") showShut();
    }
  }

  return {
    look: () => shown,
    watch: (onChange) => {
      watchers.add(onChange);
      return () => watchers.delete(onChange);
    },
    open,
    startFresh: async () => {
      const isOver = startTurn();
      try {
        await people.wipe(accountId);
      } catch {
        if (!isOver()) showShut();
        return;
      }
      if (!isOver()) await open();
    },
    // When the phone can't save it, they hear it once more next time. That is better than never.
    toldNeverSent: () => people.toldThem(accountId).catch(() => undefined),
    close: () => {
      turn = {};
      void closeAll();
    },
  };
}
