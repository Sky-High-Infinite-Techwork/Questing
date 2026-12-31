// The pretend payments service, and the controls that make it fail. No real money ever moves here.
import { createHash } from "node:crypto";

import { ServiceRefusal, type Hold, type Services } from "../slots.ts";
import { MaybeSaved, type Ledger } from "./ledger.ts";

type Payments = Services["payments"];

/**
 * What a test can ask for. Each one counts for calls that start after it, and is used once, except
 * repeat_error, which lasts. One that couldn't do its job, because the ledger failed, waits for
 * the next call. If nobody can say whether it did, the next call finds that out first. Calls take
 * turns, so one still waiting for its turn hasn't started. When a decline and a lost reply wait for
 * the same call, that one call uses both. When the test site starts its data over, the controls that
 * a running server still has are dropped. It has a control once a call has looked for new ones, even
 * a call that failed. A server that never reached its ledger can't tell old controls from new ones,
 * so it drops what it finds and says so. Ask again once a call has worked.
 */
export type PaymentControl =
  /** Say no to the next one that would have worked. A repeat of finished work is not declined. */
  | { readonly do: "decline_next"; readonly call: "hold" | "capture" | "payout" }
  /** Fail the next call before it does anything. */
  | { readonly do: "go_down_next"; readonly call: keyof Payments }
  /** Do the work of the next call, then fail as if the answer got lost. */
  | { readonly do: "lose_next_reply"; readonly call: keyof Payments }
  /** Fail every hold with this key and do nothing, like a provider that saved an error for it. */
  | { readonly do: "repeat_error"; readonly key: string }
  /** End this hold as if it ran out. Only an open hold can run out. An unknown one is a mistake. */
  | { readonly do: "expire"; readonly hold: string };

/** Gives the controls that were added since it was last asked. It is never asked twice at once. */
export type TakeControls = () => readonly PaymentControl[] | Promise<readonly PaymentControl[]>;

/** How often one call starts over. The holds are wiped at most once for each deploy. */
const mostRounds = 5;

/** The holds were wiped after this call looked, so what it knows is old. Nothing was changed. */
class NewRound extends Error {}

/** Refuses to start anywhere but on a test site, however it was imported. */
export function createTestPayments(
  ledger: Ledger,
  takeControls: TakeControls = () => [],
): Payments {
  if (process.env.QUESTING_SITE !== "test") {
    throw new Error("Pretend payments only work on a test site");
  }
  // All from the last round we knew.
  const waiting: PaymentControl[] = [];
  // Controls taken by a call that may or may not have been saved.
  const unsure: { control: PaymentControl; wasSaved: () => Promise<boolean> }[] = [];
  // Once a control names a hold that isn't there, every call fails, so a typo can't hide. A new
  // round clears this.
  let mistake: Error | null = null;
  let lastRound: string | undefined;
  // From a wipe until a call has taken in everything that was asked for before it.
  let justWiped = false;

  let lastTurn: Promise<unknown> = Promise.resolve();

  /** Puts back a control whose call failed, unless its work was saved after all. */
  function putBack(control: PaymentControl, error: unknown) {
    if (error instanceof MaybeSaved) unsure.push({ control, wasSaved: error.wasSaved });
    else waiting.push(control);
  }

  /**
   * Takes the new controls while the round can't end, so we always know which round they are from.
   * If nobody can say which round it is, they count as asked for in the last one we knew. Without
   * one they could be from before a wipe, so they are dropped and the call's error says so.
   */
  async function takeControlsOfRound() {
    let isKnown = false as boolean;
    try {
      await ledger.duringRound(async (round) => {
        isKnown = true;
        enterRound(round);
        waiting.push(...(await takeControls()));
      });
    } catch (error) {
      if (isKnown) throw error;
      const taken = await takeControls();
      if (lastRound !== undefined) waiting.push(...taken);
      else if (taken.length > 0) {
        const dropped = `dropped ${String(taken.length)} payments control(s), because no round is known yet`;
        throw new Error(dropped, { cause: error });
      }
      throw error;
    }
  }

  /** Drops everything we have if the holds were wiped since the last round we knew. */
  function enterRound(round: string) {
    if (lastRound !== undefined && round !== lastRound) {
      waiting.length = 0;
      unsure.length = 0;
      mistake = null;
      justWiped = true;
    }
    lastRound = round;
  }

  /** Changes a hold, unless the holds were wiped after we took the controls for this call. */
  function changeInRound(id: string, change: (hold: Hold | null) => Hold | null) {
    return ledger.change(id, (hold, round) => {
      if (round !== lastRound) throw new NewRound("the holds were wiped");
      return change(hold);
    });
  }

  /** Takes the new controls and ends holds. If the ledger fails, the next call tries again. */
  async function takeIn() {
    await takeControlsOfRound();
    for (let next = unsure[0]; next; next = unsure[0]) {
      const used = await next.wasSaved();
      unsure.shift();
      if (!used) waiting.push(next.control);
    }
    for (;;) {
      const next = waiting.find((control) => control.do === "expire");
      if (!next) break;
      // Right after a wipe, the hold may have been there when this was asked for.
      const isThere = (await expire(next.hold)) !== null;
      if (!isThere && !justWiped) mistake = new Error("no hold to end: " + next.hold);
      waiting.splice(waiting.indexOf(next), 1);
    }
    justWiped = false;
  }

  /** Takes the control that waits for this call, if there is one. */
  function spend(
    action: "decline_next" | "go_down_next" | "lose_next_reply",
    call: keyof Payments,
  ) {
    const index = waiting.findIndex((next) => next.do === action && next.call === call);
    return index === -1 ? undefined : waiting.splice(index, 1)[0];
  }

  /** Changes a hold. If that fails with anything but a clear no, a control it took goes back. */
  async function changeOnce(
    id: string,
    call: "hold" | "capture" | "payout",
    change: (hold: Hold | null, declines: () => boolean) => Hold | null,
  ) {
    let taken: PaymentControl | undefined;
    try {
      return await changeInRound(id, (hold) =>
        change(hold, () => {
          taken = spend("decline_next", call);
          return taken !== undefined;
        }),
      );
    } catch (error) {
      if (taken && !(error instanceof ServiceRefusal)) putBack(taken, error);
      throw error;
    }
  }

  /** One call at a time, from taking its controls to its answer, so none uses another's control. */
  function answer<T>(call: keyof Payments, work: () => Promise<T>): Promise<T> {
    const turn = lastTurn.then(() => takeTurnInRound(call, work));
    lastTurn = turn.catch(() => undefined);
    return turn;
  }

  /** Starts over when the holds were wiped halfway, as if the call came after the wipe. */
  async function takeTurnInRound<T>(call: keyof Payments, work: () => Promise<T>): Promise<T> {
    for (let left = mostRounds - 1; ; left -= 1) {
      try {
        return await takeTurn(call, work);
      } catch (error) {
        if (!(error instanceof NewRound)) throw error;
        if (left <= 0) {
          const tries = `payments gave up after ${String(mostRounds)} tries, and nothing changed`;
          throw new Error(`${tries}: the ledger said each time that the holds were just wiped`, {
            cause: error,
          });
        }
      }
    }
  }

  async function takeTurn<T>(call: keyof Payments, work: () => Promise<T>): Promise<T> {
    await takeIn();
    if (mistake) throw mistake;
    if (spend("go_down_next", call)) throw new Error("payments are down");
    const loss = spend("lose_next_reply", call);
    if (!loss) return work();
    try {
      await work();
    } catch (error) {
      // A lost no looks the same as a lost yes. After any other error there is no answer to lose.
      if (!(error instanceof ServiceRefusal)) {
        putBack(loss, error);
        throw error;
      }
    }
    throw new Error("the reply from payments got lost");
  }

  function expire(id: string) {
    return changeInRound(id, (hold) =>
      hold?.state === "held" ? { ...hold, state: "expired" } : hold,
    );
  }

  async function read(id: string) {
    const hold = await changeInRound(id, (hold) => hold);
    if (!hold || !("cardTag" in hold)) return hold;
    const { cardTag: _tag, ...visible } = hold;
    return visible;
  }

  return {
    hold: (key, cents, selection) =>
      answer("hold", async () => {
        if (waiting.some((control) => control.do === "repeat_error" && control.key === key)) {
          throw new Error("payments saved an error for this key");
        }
        if (!key.trim()) throw invalid("missing hold key");
        if (!Number.isSafeInteger(cents) || cents <= 0) throw invalid("invalid cents");
        // Bind retries without exposing the private reference in the ledger or a lookup.
        if (selection && (!selection.providerRef.trim() || !selection.cardId.trim())) {
          throw invalid("missing card selection");
        }
        const cardTag =
          selection &&
          createHash("sha256")
            .update(JSON.stringify([selection.cardId, selection.providerRef]))
            .digest("hex");
        const id = idOf(key);
        // A declined hold is saved too, so the same key can never hold money later.
        const hold = await changeOnce(
          id,
          "hold",
          (hold, declines) =>
            hold ?? {
              id,
              cents,
              ...(cardTag && { cardTag }),
              state: declines() ? "declined" : "held",
            },
        );
        if (hold?.cents !== cents) throw invalid("hold amount changed");
        if (("cardTag" in hold ? hold.cardTag : undefined) !== cardTag)
          throw invalid("hold card changed");
        if (hold.state !== "held" && hold.state !== "captured") throw ended(hold.state);
        return id;
      }),
    capture: (id) =>
      answer("capture", async () => {
        await changeOnce(id, "capture", (found, declines) => {
          const hold = there(found);
          if (hold.state === "captured") return hold;
          // Not "declined": that means this charge was declined, and it may be tried again.
          if (hold.state === "declined") throw invalid("hold declined");
          if (hold.state !== "held") throw ended(hold.state);
          if (declines()) throw new ServiceRefusal("declined", "capture declined");
          return { ...hold, state: "captured", paidTo: null };
        });
      }),
    release: (id) =>
      answer("release", async () => {
        await changeInRound(id, (found) => {
          const hold = there(found);
          if (hold.state === "captured") throw new ServiceRefusal("captured", "hold captured");
          return hold.state === "held" ? { ...hold, state: "released" } : hold;
        });
      }),
    payout: (id, worker) =>
      answer("payout", async () => {
        await changeOnce(id, "payout", (found, declines) => {
          const hold = there(found);
          if (hold.state !== "captured") throw invalid("funds not captured");
          if (!worker.trim()) throw invalid("missing worker");
          if (hold.paidTo === worker) return hold;
          if (hold.paidTo !== null) throw invalid("already paid");
          if (declines()) throw new ServiceRefusal("declined", "payout declined");
          return { ...hold, paidTo: worker };
        });
      }),
    findHold: (key) => answer("findHold", () => read(idOf(key))),
    readHold: (id) => answer("readHold", () => read(id)),
  };
}

/** Refuses a hold that isn't there. */
function there(hold: Hold | null) {
  if (!hold) throw invalid("unknown hold");
  return hold;
}

/** The id comes from the key, so one key can never name two holds. */
function idOf(key: string) {
  return "hold:" + key;
}

function invalid(message: string) {
  return new ServiceRefusal("invalid", message);
}

function ended(state: "declined" | "released" | "expired") {
  return new ServiceRefusal(state, "hold " + state);
}
