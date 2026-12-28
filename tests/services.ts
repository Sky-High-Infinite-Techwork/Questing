// One isolated provider set per test. Only the test gets the controls and receipts.
import type { ServiceTown } from "@questing/shared/service-area";

import { createTestTexts, type Text } from "../server/src/services/sms/texts.ts";
import {
  ServiceRefusal,
  type Email,
  type Hold,
  type IdCheckResult,
  type Services,
  type Weather,
} from "../server/src/services/slots.ts";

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
  const emails: (Email & { key: string })[] = [];
  // Set a town's weather here. Every other town is clear.
  const weather = new Map<ServiceTown, Weather>();
  const payouts: { id: string; worker: string; cents: number }[] = [];
  const holds = new Map<string, Hold>();

  // Reject like a network call, but apply each operation atomically in memory.
  function call<T>(slot: keyof Services, run: () => T | Promise<T>): Promise<T> {
    return Promise.resolve().then(() => {
      if (offline.has(slot)) throw new Error("service offline");
      return run();
    });
  }

  function invalid(message: string) {
    return new ServiceRefusal("invalid", message);
  }

  function lookup(id: string) {
    const hold = holds.get(id);
    if (!hold) throw invalid("unknown hold");
    return hold;
  }

  /** Gives a copy, so a caller can't change the saved hold. */
  function snapshot(id: string) {
    const hold = holds.get(id);
    return hold ? { ...hold } : null;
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
          if (!key.trim()) throw invalid("missing hold key");
          if (!Number.isSafeInteger(cents) || cents <= 0) throw invalid("invalid cents");
          const id = "hold:" + key;
          const previous = holds.get(id);
          if (!previous) holds.set(id, { id, cents, state: "held" });
          else if (previous.cents !== cents) throw invalid("hold amount changed");
          else if (previous.state !== "held" && previous.state !== "captured") {
            throw new ServiceRefusal(previous.state, "hold " + previous.state);
          }
          return id;
        }),
      capture: (id) =>
        call("payments", () => {
          const { cents, state } = lookup(id);
          if (state === "captured") return;
          if (state !== "held") throw new ServiceRefusal(state, "hold " + state);
          holds.set(id, { id, cents, state: "captured", paidTo: null });
        }),
      release: (id) =>
        call("payments", () => {
          const { cents, state } = lookup(id);
          if (state === "captured") throw new ServiceRefusal(state, "hold captured");
          if (state === "held") holds.set(id, { id, cents, state: "released" });
        }),
      payout: (id, worker) =>
        call("payments", () => {
          const hold = lookup(id);
          if (hold.state !== "captured") throw invalid("funds not captured");
          if (!worker.trim()) throw invalid("missing worker");
          if (hold.paidTo === worker) return;
          if (hold.paidTo !== null) throw invalid("already paid");
          holds.set(id, { ...hold, paidTo: worker });
          payouts.push({ id, worker, cents: hold.cents });
        }),
      findHold: (key) => call("payments", () => snapshot("hold:" + key)),
      readHold: (id) => call("payments", () => snapshot(id)),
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
    email: {
      send: (key, { to, subject, text }) =>
        call("email", () => {
          if (!key.trim()) throw invalid("missing email key");
          const sent = emails.find((email) => email.key === key);
          if (!sent) emails.push({ key, to, subject, text });
          else if (sent.to !== to || sent.subject !== subject || sent.text !== text) {
            throw invalid("email changed");
          }
        }),
    },
    weather: {
      now: (town) => call("weather", () => weather.get(town) ?? "clear"),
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
  };
  return { services, offline, idChecks, texts, notifications, emails, weather, payouts };
}
