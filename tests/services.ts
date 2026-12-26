// One isolated provider set per test. Only the test gets the controls and receipts.
import type { IdCheck, IdCheckResult, Services } from "../server/src/services/slots.ts";

type Hold = {
  cents: number;
  state: "held" | "captured" | "released";
  paidTo?: string;
};

type FakeIdCheck = {
  person: string;
  result: IdCheckResult;
  /** Set this to stand for a check the provider has ended, so its page can't open again. */
  isEnded: boolean;
};

export function fakeServices() {
  const offline = new Set<keyof Services>();
  // What the provider holds, by check id, oldest first. A test sets a result to stand for the
  // person using the page.
  const idChecks = new Map<string, FakeIdCheck>();
  let pagesOpened = 0;
  const texts: { phone: string; code: string }[] = [];
  const notifications: { person: string; message: string }[] = [];
  const payouts: { id: string; worker: string; cents: number }[] = [];
  const holds = new Map<string, Hold>();

  // Reject like a network call, but apply each operation atomically in memory.
  function call<T>(slot: keyof Services, run: () => T): Promise<T> {
    return Promise.resolve().then(() => {
      if (offline.has(slot)) throw new Error("service offline");
      return run();
    });
  }

  function lookup(id: string) {
    const hold = holds.get(id);
    if (!hold) throw new Error("unknown hold");
    return hold;
  }

  function lookupIdCheck({ provider, id }: IdCheck) {
    const found = idChecks.get(id);
    if (provider !== "fake" || !found) throw new Error("unknown ID check");
    return found;
  }

  /** Only a check that waits for photos, or failed, can be tried again. */
  function refuseDecided({ result }: FakeIdCheck) {
    if (result !== "photos_missing" && result !== "check_failed") {
      throw new Error("ID check can't be reopened");
    }
  }

  const services: Services = {
    payments: {
      hold: (key, cents) =>
        call("payments", () => {
          if (!key.trim()) throw new Error("missing hold key");
          if (!Number.isSafeInteger(cents) || cents <= 0) throw new Error("invalid cents");
          const id = "hold:" + key;
          const previous = holds.get(id);
          if (!previous) holds.set(id, { cents, state: "held" });
          else if (previous.state === "released") throw new Error("hold released");
          else if (previous.cents !== cents) throw new Error("hold amount changed");
          return id;
        }),
      capture: (id) =>
        call("payments", () => {
          const hold = lookup(id);
          if (hold.state === "released") throw new Error("hold released");
          hold.state = "captured";
        }),
      release: (id) =>
        call("payments", () => {
          const hold = lookup(id);
          if (hold.state === "captured") throw new Error("hold captured");
          hold.state = "released";
        }),
      payout: (id, worker) =>
        call("payments", () => {
          const hold = lookup(id);
          if (hold.state !== "captured") throw new Error("funds not captured");
          if (!worker.trim()) throw new Error("missing worker");
          if (hold.paidTo === worker) return;
          if (hold.paidTo !== undefined) throw new Error("already paid");
          hold.paidTo = worker;
          payouts.push({ id, worker, cents: hold.cents });
        }),
    },
    sms: {
      sendCode: (phone, code) =>
        call("sms", () => {
          texts.push({ phone, code });
        }),
    },
    push: {
      send: (person, message) =>
        call("push", () => {
          notifications.push({ person, message });
        }),
    },
    identity: {
      openPage: (person, last) =>
        call("identity", () => {
          if (!person.trim()) throw new Error("missing person");
          const previous = last && lookupIdCheck(last);
          if (previous && previous.person !== person) throw new Error("someone else's ID check");
          if (previous) refuseDecided(previous);
          // Named after what was asked, so asking twice finds the same check.
          let id = last ? last.id : `first:${person}`;
          if (previous?.isEnded) id = `after:${id}`;
          const check = idChecks.get(id) ?? { person, result: "photos_missing", isEnded: false };
          refuseDecided(check);
          idChecks.set(id, check);
          pagesOpened += 1;
          const pageUrl = `https://id.example/${encodeURIComponent(id)}/${String(pagesOpened)}`;
          return { check: { provider: "fake", id }, pageUrl };
        }),
      result: (check) => call("identity", () => lookupIdCheck(check).result),
      forget: (person) =>
        call("identity", () => {
          if (!person.trim()) throw new Error("missing person");
          for (const [id, check] of idChecks) if (check.person === person) idChecks.delete(id);
        }),
    },
  };
  return { services, offline, idChecks, texts, notifications, payouts };
}
