// One isolated provider set per test. Only the test gets the controls and receipts.
import type { ServiceTown } from "@questing/shared/service-area";

import { chooseEmail } from "../server/src/services/email/email.ts";
import { chooseModeration } from "../server/src/services/moderation/moderation.ts";
import { createMemoryLedger, type Ledger } from "../server/src/services/payments/ledger.ts";
import {
  createTestPayments,
  type PaymentControl,
} from "../server/src/services/payments/stand-in.ts";
import { createTestTexts, type Text } from "../server/src/services/sms/texts.ts";
import {
  type Email,
  type IdCheckResult,
  type PhotoKind,
  type Services,
  type Weather,
  type WordKind,
} from "../server/src/services/slots.ts";
import { chooseWeather } from "../server/src/services/weather/weather.ts";

/** What the pretend services need to work. They refuse on any other site. */
const testSite = { QUESTING_SITE: "test" };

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
  // Each key goes out once for as long as these services live. So after a test empties this list,
  // sending the same email with the same key again adds nothing.
  const emails: (Email & { key: string })[] = [];
  const email = chooseEmail(testSite, (sent, key) => void emails.push({ key, ...sent }));
  // Set a town's weather here. Every other town keeps the test server's weather.
  const townWeather = chooseWeather(testSite);
  const weather = new Map<ServiceTown, Weather>();
  const testModeration = chooseModeration(testSite);
  // Set a score here to have it find something wrong. Everything else scores 0.
  const moderation = {
    words: {} as Partial<Record<WordKind, number>>,
    photo: {} as Partial<Record<PhotoKind, number>>,
    /** Turn this on to stand for the real service, which needs the person's yes. */
    leavesOurServer: testModeration.leavesOurServer,
    /** Everything it was asked about, oldest first. */
    asked: [] as (string | Uint8Array)[],
  };
  const payouts: { id: string; worker: string; cents: number }[] = [];
  // What the store holds, by key. A test puts a file here to stand for a phone sending it.
  const stored = new Map<string, Uint8Array>();
  // Add one to make a payment call fail in that way.
  const paymentControls: PaymentControl[] = [];
  const payments = onTestSite(() =>
    createTestPayments(noteEachPayout(payouts), () => paymentControls.splice(0)),
  );

  // Reject like a network call, but apply each operation atomically in memory.
  function call<T>(slot: keyof Services, run: () => T | Promise<T>): Promise<T> {
    return Promise.resolve().then(() => {
      if (offline.has(slot)) throw new Error("service offline");
      return run();
    });
  }

  function newestIdCheck(person: string) {
    if (!person.trim()) throw new Error("missing person");
    const newest = [...idChecks].reverse().find(([, check]) => check.person === person);
    return newest && { id: newest[0], ...newest[1] };
  }

  const services: Services = {
    payments: {
      hold: (key, cents) => call("payments", () => payments.hold(key, cents)),
      capture: (id) => call("payments", () => payments.capture(id)),
      release: (id) => call("payments", () => payments.release(id)),
      payout: (id, worker) => call("payments", () => payments.payout(id, worker)),
      findHold: (key) => call("payments", () => payments.findHold(key)),
      readHold: (id) => call("payments", () => payments.readHold(id)),
    },
    sms: {
      sendCode: (phone, code) => call("sms", () => sms.sendCode(phone, code)),
      sendNotice: (phone, words) => call("sms", () => sms.sendNotice(phone, words)),
    },
    push: {
      send: (person, message) =>
        call("push", () => {
          notifications.push({ person, message });
        }),
    },
    email: {
      // Copied now, because the call runs a moment later.
      send: (key, message) => {
        const copy = { ...message };
        return call("email", () => email.send(key, copy));
      },
    },
    weather: {
      now: (town) => call("weather", () => weather.get(town) ?? townWeather.now(town)),
    },
    moderation: {
      get leavesOurServer() {
        return moderation.leavesOurServer;
      },
      scoreWords: (text) =>
        call("moderation", async () => {
          moderation.asked.push(text);
          return { ...(await testModeration.scoreWords(text)), ...moderation.words };
        }),
      scorePhoto: (photo) =>
        call("moderation", async () => {
          moderation.asked.push(photo);
          return { ...(await testModeration.scorePhoto(photo)), ...moderation.photo };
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
  return {
    services,
    offline,
    idChecks,
    stored,
    texts,
    notifications,
    emails,
    weather,
    moderation,
    payouts,
    paymentControls,
  };
}

/** Payments look at the process's own setting, so this puts it back right after. */
function onTestSite<T>(run: () => T): T {
  const before = process.env.QUESTING_SITE;
  Object.assign(process.env, testSite);
  try {
    return run();
  } finally {
    if (before === undefined) delete process.env.QUESTING_SITE;
    else process.env.QUESTING_SITE = before;
  }
}

/** A ledger that adds a receipt each time a worker is really paid, so paying twice would show. */
function noteEachPayout(payouts: { id: string; worker: string; cents: number }[]): Ledger {
  const ledger = createMemoryLedger();
  return {
    ...ledger,
    change: (id, change) =>
      ledger.change(id, (before, round) => {
        const after = change(before, round);
        if (after !== before && after?.state === "captured" && after.paidTo !== null) {
          payouts.push({ id, worker: after.paidTo, cents: after.cents });
        }
        return after;
      }),
  };
}
