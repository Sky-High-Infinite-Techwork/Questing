// One isolated provider set per test. Only the test gets the controls and receipts.
import { createTestTexts, type Text } from "../server/src/services/sms/texts.ts";
import type { IdCheckResult, Services } from "../server/src/services/slots.ts";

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
  const texts: Text[] = [];
  const sms = createTestTexts((text) => void texts.push(text));
  const notifications: { person: string; message: string }[] = [];
  const payouts: { id: string; worker: string; cents: number }[] = [];
  const holds = new Map<string, Hold>();
  // What the store holds, by key. A test puts a file here to stand for a phone sending it.
  const stored = new Map<string, Uint8Array>();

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

  function newestIdCheck(person: string) {
    if (!person.trim()) throw new Error("missing person");
    const newest = [...idChecks].reverse().find(([, check]) => check.person === person);
    return newest && { id: newest[0], ...newest[1] };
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
      openPage: (person) =>
        call("identity", () => {
          const newest = newestIdCheck(person);
          // Only a check that waits for photos, or failed, can be tried again.
          if (newest && newest.result !== "photos_missing" && newest.result !== "check_failed") {
            throw new Error("ID check can't be reopened");
          }
          pagesOpened += 1;
          let id = newest?.id;
          if (id === undefined || newest?.isEnded) {
            id = `${person}:${String(pagesOpened)}`;
            idChecks.set(id, { person, result: "photos_missing", isEnded: false });
          }
          const pageUrl = `https://id.example/${encodeURIComponent(id)}/${String(pagesOpened)}`;
          return { check: { provider: "fake", id }, pageUrl };
        }),
      newestCheck: (person) =>
        call("identity", () => {
          const newest = newestIdCheck(person);
          return newest
            ? { check: { provider: "fake", id: newest.id }, result: newest.result }
            : null;
        }),
      forget: (person) =>
        call("identity", () => {
          if (!person.trim()) throw new Error("missing person");
          for (const [id, check] of idChecks) if (check.person === person) idChecks.delete(id);
        }),
    },
    files: {
      linkToSend: (key, contentType) =>
        call("files", () => ({
          url: `https://files.example/send/${key}`,
          headers: { "Content-Type": contentType },
        })),
      linkToOpen: (key) => call("files", () => `https://files.example/open/${key}`),
      read: (key) => call("files", () => stored.get(key) ?? null),
      delete: (key) =>
        call("files", () => {
          stored.delete(key);
        }),
    },
  };
  return { services, offline, idChecks, stored, texts, notifications, payouts };
}
