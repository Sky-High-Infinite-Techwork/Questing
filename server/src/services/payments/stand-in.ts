// The pretend payments service, and the controls that make it fail. No real money ever moves here.
import { ServiceRefusal, type Hold, type Services } from "../slots.ts";
import type { Ledger } from "./ledger.ts";

type Payments = Services["payments"];

/** What a test can ask for. Each one is used once, except repeat_error, which lasts. */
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

/** Gives the controls that were added since it was last asked. */
export type TakeControls = () => readonly PaymentControl[] | Promise<readonly PaymentControl[]>;

export function createTestPayments(
  ledger: Ledger,
  takeControls: TakeControls = () => [],
): Payments {
  const waiting: PaymentControl[] = [];
  // Once a control names a hold that isn't there, every call fails, so a typo can't hide.
  let mistake: Error | null = null;

  let lastTurn: Promise<unknown> = Promise.resolve();

  /** Takes the new controls and ends holds. If the ledger fails, the next call tries again. */
  async function takeIn() {
    waiting.push(...(await takeControls()));
    for (;;) {
      const next = waiting.find((control) => control.do === "expire");
      if (!next) return;
      if (!(await expire(next.hold))) mistake = new Error("no hold to end: " + next.hold);
      waiting.splice(waiting.indexOf(next), 1);
    }
  }

  /** Says whether a control is waiting for this call, and uses it up. */
  function spend(
    action: "decline_next" | "go_down_next" | "lose_next_reply",
    call: keyof Payments,
  ) {
    const index = waiting.findIndex((next) => next.do === action && next.call === call);
    if (index === -1) return false;
    waiting.splice(index, 1);
    return true;
  }

  async function answer<T>(call: keyof Payments, work: () => Promise<T>): Promise<T> {
    // One call at a time, so none can slip past a control that another is still putting in place.
    const turn = lastTurn.then(takeIn);
    lastTurn = turn.catch(() => undefined);
    await turn;
    if (mistake) throw mistake;
    if (spend("go_down_next", call)) throw new Error("payments are down");
    if (!spend("lose_next_reply", call)) return work();
    // A lost no looks the same as a lost yes.
    await Promise.allSettled([work()]);
    throw new Error("the reply from payments got lost");
  }

  function expire(id: string) {
    return ledger.change(id, (hold) =>
      hold?.state === "held" ? { ...hold, state: "expired" } : hold,
    );
  }

  /** Changes a hold that must be there. */
  async function change(id: string, next: (hold: Hold) => Hold) {
    await ledger.change(id, (hold) => {
      if (!hold) throw invalid("unknown hold");
      return next(hold);
    });
  }

  const read = (id: string) => ledger.change(id, (hold) => hold);

  return {
    hold: (key, cents) =>
      answer("hold", async () => {
        if (waiting.some((control) => control.do === "repeat_error" && control.key === key)) {
          throw new Error("payments saved an error for this key");
        }
        if (!key.trim()) throw invalid("missing hold key");
        if (!Number.isSafeInteger(cents) || cents <= 0) throw invalid("invalid cents");
        const id = idOf(key);
        // A declined hold is saved too, so the same key can never hold money later.
        const hold = await ledger.change(
          id,
          (hold) =>
            hold ?? { id, cents, state: spend("decline_next", "hold") ? "declined" : "held" },
        );
        if (hold?.cents !== cents) throw invalid("hold amount changed");
        if (hold.state !== "held" && hold.state !== "captured") throw ended(hold.state);
        return id;
      }),
    capture: (id) =>
      answer("capture", () =>
        change(id, (hold) => {
          if (hold.state === "captured") return hold;
          // Not "declined": that means this charge was declined, and it may be tried again.
          if (hold.state === "declined") throw invalid("hold declined");
          if (hold.state !== "held") throw ended(hold.state);
          if (spend("decline_next", "capture")) {
            throw new ServiceRefusal("declined", "capture declined");
          }
          return { id, cents: hold.cents, state: "captured", paidTo: null };
        }),
      ),
    release: (id) =>
      answer("release", () =>
        change(id, (hold) => {
          if (hold.state === "captured") throw new ServiceRefusal("captured", "hold captured");
          return hold.state === "held" ? { ...hold, state: "released" } : hold;
        }),
      ),
    payout: (id, worker) =>
      answer("payout", () =>
        change(id, (hold) => {
          if (hold.state !== "captured") throw invalid("funds not captured");
          if (!worker.trim()) throw invalid("missing worker");
          if (hold.paidTo === worker) return hold;
          if (hold.paidTo !== null) throw invalid("already paid");
          if (spend("decline_next", "payout")) {
            throw new ServiceRefusal("declined", "payout declined");
          }
          return { ...hold, paidTo: worker };
        }),
      ),
    findHold: (key) => answer("findHold", () => read(idOf(key))),
    readHold: (id) => answer("readHold", () => read(id)),
  };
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
