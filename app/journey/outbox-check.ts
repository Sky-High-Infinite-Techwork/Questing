// Only for the simulated phone run. It uses the real store and outbox with no screen: it tells the
// run what waits on this phone, and does what the run asks. Our server has no such address, so in
// every other journey it stops at once.
import Constants from "expo-constants";

import { onGoodMoment } from "../outbox/good-moments";
import { openOutbox, type Outbox } from "../outbox/outbox";
import { setUpWakeUps, wakeWhileWaiting } from "../outbox/while-closed";
import { createPeopleStore } from "../store/people-store";
import { storeWasChecked } from "./store-check";

const { serverUrl } = Constants.expoConfig?.extra as { serverUrl: string };

interface Ask {
  /** Missing when there is nothing to do. */
  readonly number?: number;
  /** Sign this person in. */
  readonly signIn?: { readonly accountId: string; readonly token: string };
  /** Save these quests, in this order. */
  readonly saves?: readonly string[];
}

/** Tells the run which opening of the app is speaking, so it can ignore one it closed. */
const launch = String(Date.now());
const people = createPeopleStore(() => Promise.resolve(0));
/** The last ask it did. The run repeats an ask until it hears this, because an answer can get lost. */
let done = 0;
let person = "nobody";
let outbox: Outbox | null = null;
let stopListening = () => {};

setUpWakeUps(() => Promise.resolve(outbox));

async function signIn({ accountId, token }: NonNullable<Ask["signIn"]>): Promise<void> {
  stopListening();
  outbox?.close();
  const opened = await people.open(accountId);
  if (!opened.ok) throw new Error(`could not open, ${opened.why}: ${String(opened.cause)}`);
  const mine = await openOutbox({
    store: opened.store,
    signIn: { accountId, token },
    serverUrl,
    refresh: () => Promise.resolve(),
    onSignInEnded: () => (person = "signed out"),
    onUpdateNeeded: () => (person = "too old"),
  });
  const stops = [onGoodMoment(mine.tryNow), wakeWhileWaiting(mine)];
  stopListening = () => {
    stops.forEach((stop) => {
      stop();
    });
  };
  person = token;
  outbox = mine;
}

async function save(questId: string): Promise<void> {
  const about = { questId, words: { name: "your save" }, refreshes: [] };
  const saved = await outbox?.enqueue("saveQuest", { questId }, about);
  if (!saved?.ok) throw new Error(`could not save: ${saved?.why ?? "nobody is signed in"}`);
}

/** Says who is signed in and what waits, like "pat/waiting,held", and gets what to do next. */
async function askTheRun(): Promise<Ask | "stop"> {
  const waits = outbox?.list().map(({ state }) => state.at) ?? [];
  const said = `${encodeURIComponent(person)}/${waits.join() || "nothing"}`;
  try {
    const response = await fetch(`${serverUrl}/journey/outbox/${launch}/${String(done)}/${said}`);
    return response.ok ? ((await response.json()) as Ask) : "stop";
  } catch {
    return {}; // No signal, so it asks again.
  }
}

async function followTheRun(): Promise<void> {
  await storeWasChecked; // Both use the phone's one list of keys.
  for (let ask = await askTheRun(); ask !== "stop"; ask = await askTheRun()) {
    try {
      if (ask.signIn) await signIn(ask.signIn);
      for (const questId of ask.saves ?? []) await save(questId);
    } catch (error) {
      person = `failed: ${String(error)}`;
    }
    done = ask.number ?? done;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

void followTheRun();
