// Only for the simulated phone run. It uses the real store, outbox and saved answers: it tells the run
// what waits on this phone, and does what the run asks. Only journey-app.tsx shows any of it. Our
// server has no such address, so in every other journey it stops at once.
import Constants from "expo-constants";
import { File, Paths } from "expo-file-system";
import { AppState } from "react-native";

import { openReads, type Reads } from "../data/open-reads";
import { cleanPhoto } from "../files/clean-photo";
import { type Files, openFiles } from "../files/open-files";
import { addPhoto } from "../files/phone-files";
import { onGoodMoment } from "../outbox/good-moments";
import { openOutbox, type Outbox } from "../outbox/outbox";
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
  /** Sign this person in, show their account, and do both again by itself when the app opens. */
  readonly show?: Person;
  /** Save these quests, in this order. */
  readonly saves?: readonly string[];
  /** Get this photo as if the person chose it, and send it as proof. */
  readonly photo?: { readonly name: string; readonly questId: string };
  /** Open this photo, and keep saying how that goes. */
  readonly open?: string;
}

/** Tells the run which opening of the app is speaking, so it can ignore one it closed. */
const launch = String(Date.now());
const people = createPeopleStore(() => Promise.resolve(0));
/** The last ask it did. The run repeats an ask until it hears this, because an answer can get lost. */
let done = 0;
let person = "nobody";
let outbox: Outbox | null = null;
let store: Store | null = null;
let files: Files | null = null;
let reads: Reads | null = null;
/** What the test screen shows. Null while the usual app is on screen. */
let shownReads: Reads | null = null;
const screens = new Set<() => void>();
/** Who the test screen is for, so it opens with no word from the run. Always a made-up person. */
const shownPerson = new File(Paths.document, "journey-person.json");
/** The photo that is open. */
let openId: string | null = null;
let stopListening = () => {};

/** How each send to our server went, and when the app came and went. The run prints it. */
let notes: string[] = [];
// DIAGNOSIS ONLY, taken out before this merges: the same notes in a file, so they can be read with no network.
const allNotes: string[] = [];
const notesFile = new File(Paths.document, "journey-notes.txt");
let writing = Promise.resolve();
const note = (what: string) => {
  const line = `${new Date().toISOString()} ${what}`;
  allNotes.push(line);
  writing = writing
    .then(() => notesFile.write(allNotes.join("\n")))
    .then(
      () => undefined,
      () => undefined,
    );
  return notes.push(line);
};
note(`started, ${String(AppState.currentState)}`);
AppState.addEventListener("change", note);
let sends = 0;
let lastTick = Date.now();
setInterval(() => {
  const now = Date.now();
  if (now - lastTick > 2000) note(`was paused for ${String(now - lastTick)} ms`);
  lastTick = now;
}, 250);
const usualFetch = globalThis.fetch;
globalThis.fetch = async (address, init) => {
  const path = (address instanceof Request ? address.url : String(address))
    .replace(serverUrl, "")
    .replace(/\?.*/, "");
  const isPoll = path.startsWith("/journey/");
  const about = `${String(++sends)} ${isPoll ? "poll" : path}`;
  const from = Date.now();
  if (!isPoll) note(`${about} asks`);
  const slow = setTimeout(() => note(`${about} still waits after 2 s`), 2000);
  try {
    const response = await usualFetch(address, init);
    const took = Date.now() - from;
    if (!isPoll || took > 2000)
      note(`${about} got ${String(response.status)} in ${String(took)} ms`);
    return response;
  } catch (error) {
    note(`${about} got no answer in ${String(Date.now() - from)} ms: ${String(error)}`);
    throw error;
  } finally {
    clearTimeout(slow);
  }
};

setUpWakeUps(() => Promise.resolve(outbox));

export const lookAtShownReads = () => shownReads;

export function watchShownReads(onChange: () => void): () => void {
  screens.add(onChange);
  return () => screens.delete(onChange);
}

function showReads(next: Reads | null): void {
  shownReads = next;
  screens.forEach((onChange) => {
    onChange();
  });
}

async function signIn({ accountId, token }: Person): Promise<void> {
  stopListening();
  outbox?.close();
  files?.close();
  reads?.close();
  showReads(null);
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

async function show(who: Person): Promise<void> {
  await signIn(who);
  await shownPerson.write(JSON.stringify(who));
  showReads(reads);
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
  const told = notes;
  const query = told.length > 0 ? `?notes=${encodeURIComponent(told.join("\n"))}` : "";
  try {
    const response = await fetch(
      `${serverUrl}/journey/outbox/${launch}/${String(done)}/${said}${query}`,
    );
    notes = notes.slice(told.length);
    return response.ok ? ((await response.json()) as Ask) : "stop";
  } catch {
    return {}; // No signal, so it asks again.
  }
}

async function followTheRun(): Promise<void> {
  await storeWasChecked; // Both use the phone's one list of keys.
  if (shownPerson.exists) {
    await show(JSON.parse(await shownPerson.text()) as Person).catch((error: unknown) => {
      person = `failed: ${String(error)}`;
    });
  }
  for (let ask = await askTheRun(); ask !== "stop"; ask = await askTheRun()) {
    try {
      if (ask.signIn) await signIn(ask.signIn);
      if (ask.show) await show(ask.show);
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
