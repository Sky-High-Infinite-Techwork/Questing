// Only for the simulated phone run. It uses the real store, outbox and saved answers: it tells the run
// what waits on this phone, and does what the run asks. Only journey-app.tsx shows any of it. Our
// server has no such address, so in every other journey it stops at once.
import Constants from "expo-constants";
import { File, Paths } from "expo-file-system";

import { openReads, type Reads } from "../data/open-reads";
import { cleanPhoto } from "../files/clean-photo";
import { type Files, openFiles } from "../files/open-files";
import { addPhoto } from "../files/phone-files";
import { onGoodMoment } from "../outbox/good-moments";
import { openOutbox, type Outbox } from "../outbox/outbox";
import { countUnsent } from "../outbox/things";
import { setUpWakeUps, wakeWhileWaiting } from "../outbox/while-closed";
import type { Store } from "../store/people-store";
import { createPeopleStore } from "../store/people-store";
import { storeWasChecked } from "./store-check";

const { serverUrl } = Constants.expoConfig?.extra as { serverUrl: string };

interface Person {
  readonly accountId: string;
  readonly token: string;
}

interface Ask {
  /** Missing when there is nothing to do. */
  readonly number?: number;
  /** Sign this person in. */
  readonly signIn?: Person;
  /** From now on, show whoever is signed in the test screen where Home would be. */
  readonly standIn?: boolean;
  /** Save these quests, in this order. */
  readonly saves?: readonly string[];
  /** Get this photo as if the person chose it, and send it as proof. */
  readonly photo?: { readonly name: string; readonly questId: string };
  /** Open this photo, and keep saying how that goes. */
  readonly open?: string;
}

/** Tells the run which opening of the app is speaking, so it can ignore one it closed. */
const launch = String(Date.now());
/** The app uses this one too. Two would write over each other's changes to the phone's list of keys. */
export const people = createPeopleStore(countUnsent);
/** The last ask it did. The run repeats an ask until it hears this, because an answer can get lost. */
let done = 0;
let person = "nobody";
let outbox: Outbox | null = null;
let store: Store | null = null;
let files: Files | null = null;
let reads: Reads | null = null;
/** It is there once the run asked for the test screen, so that shows again with no word from the run. */
const standInAsked = new File(Paths.document, "journey-stand-in");
let isStandInShown = standInAsked.exists;
const screens = new Set<() => void>();
/** The photo that is open. */
let openId: string | null = null;
let stopListening = () => {};

setUpWakeUps(() => Promise.resolve(outbox));

export const lookAtStandIn = () => isStandInShown;

export function watchStandIn(onChange: () => void): () => void {
  screens.add(onChange);
  return () => screens.delete(onChange);
}

function showStandIn(): void {
  if (isStandInShown) return;
  standInAsked.create();
  isStandInShown = true;
  screens.forEach((onChange) => {
    onChange();
  });
}

async function signIn({ accountId, token }: Person): Promise<void> {
  stopListening();
  outbox?.close();
  files?.close();
  reads?.close();
  openId = null;
  const opened = await people.open(accountId);
  if (!opened.ok) throw new Error(`could not open, ${opened.why}: ${String(opened.cause)}`);
  const setup = {
    store: opened.store,
    signIn: { accountId, token },
    serverUrl,
    onSignInEnded: () => (person = "signed out"),
    onUpdateNeeded: () => (person = "too old"),
  };
  const myReads = openReads(setup);
  reads = myReads;
  const mine = await openOutbox({ ...setup, refresh: myReads.refresh });
  files = openFiles(setup);
  store = opened.store;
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

async function sendPhoto({ name, questId }: NonNullable<Ask["photo"]>): Promise<void> {
  if (!store) throw new Error("nobody is signed in");
  const chosen = new File(Paths.cache, name);
  await File.downloadFileAsync(`${serverUrl}/journey/photo/${name}`, chosen, { idempotent: true });
  const content = await cleanPhoto(chosen.uri);
  if (!content) throw new Error(`could not clean ${name}`);
  const added = await addPhoto(store, content);
  if (!added.ok) throw new Error(`could not keep ${name}: ${added.why}`);
  const proof = {
    kind: "before_photo",
    fileId: added.id,
    takenAt: new Date().toISOString(),
  } as const;
  const about = { questId, words: { name: "your photo" }, refreshes: [] };
  const saved = await outbox?.enqueue("addProof", { questId, proof }, about);
  if (!saved?.ok) throw new Error(`could not save: ${saved?.why ?? "nobody is signed in"}`);
}

/** Like "ready 5120", with the size of the copy on this phone. */
function howOpeningGoes(id: string): string {
  const file = files?.look(id) ?? { status: "opening" };
  return file.status === "ready" ? `ready ${String(new File(file.uri).size)}` : file.status;
}

/** Says who is signed in and what waits, like "pat/waiting,held", and gets what to do next. */
async function askTheRun(): Promise<Ask | "stop"> {
  const waits = outbox?.list().map(({ state }) => state.at) ?? [];
  const photo = openId === null ? "" : `/${encodeURIComponent(howOpeningGoes(openId))}`;
  const said = `${encodeURIComponent(person)}/${waits.join() || "nothing"}${photo}`;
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
      if (ask.standIn) showStandIn();
      if (ask.photo) await sendPhoto(ask.photo);
      if (ask.open !== undefined) {
        openId = ask.open;
        files?.watch(openId, () => undefined);
        await files?.load(openId);
      }
      for (const questId of ask.saves ?? []) await save(questId);
    } catch (error) {
      person = `failed: ${String(error)}`;
    }
    done = ask.number ?? done;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

void followTheRun();
