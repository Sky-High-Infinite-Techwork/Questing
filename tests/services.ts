// One isolated provider set per test. Only the test gets the controls and receipts.
import { createTestTexts, type Text } from "../server/src/services/sms/texts.ts";
import type { Services } from "../server/src/services/slots.ts";

type Hold = {
  cents: number;
  state: "held" | "captured" | "released";
  paidTo?: string;
};

export function fakeServices() {
  const offline = new Set<keyof Services>();
  const verified = new Set<string>();
  const texts: Text[] = [];
  const sms = createTestTexts((text) => void texts.push(text));
  const notifications: { person: string; message: string }[] = [];
  const payouts: { id: string; worker: string; cents: number }[] = [];
  const holds = new Map<string, Hold>();

  // Reject like a network call, but apply each operation atomically in memory.
  function call<T>(slot: keyof Services, run: () => T | Promise<T>): Promise<T> {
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
      sendCode: (phone, code) => call("sms", () => sms.sendCode(phone, code)),
    },
    push: {
      send: (person, message) =>
        call("push", () => {
          notifications.push({ person, message });
        }),
    },
    identity: {
      check: (person) => call("identity", () => verified.has(person)),
    },
  };
  return { services, offline, verified, texts, notifications, payouts };
}
