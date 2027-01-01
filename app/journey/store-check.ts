// Only for the simulated phone run. It saves with the phone's real secure store and encrypted
// database, reads the raw files, and tells the run what it found through the address it asks for.
// The server has no such address.
import Constants from "expo-constants";
import { File } from "expo-file-system";

import { forgetOldAnswers, readAnswer, saveAnswer } from "../data/answers";
import { readSaved } from "../session/phone-store";
import { openDatabase } from "../store/database";
import { endLater, keepEndKey, readKeysToEnd, removeKeyToEnd } from "../store/end-keys";
import { createPeopleStore, type Store } from "../store/people-store";
import { steps } from "../store/tables";

const { commit, serverUrl } = Constants.expoConfig?.extra as { commit: string; serverUrl: string };

const pat = "00000000-0000-4000-8000-000000000001";
/** Nobody in the made-up world, because this wipes them at every start and other journeys go on after one. */
const visitor = "00000000-0000-4000-8000-0000000000ff";
const add = "INSERT INTO kept VALUES ('fence', ?, 9999999999999)";
const all = "SELECT value FROM kept";
/** Easy to find in a file that is not encrypted. */
const words = "Mend the north fence before snow";
const question = { name: "loadMyAccount", input: "{}" } as const;
const answer = {
  accountId: pat,
  firstName: "Pat",
  town: words,
  findsWork: true,
  postsQuests: false,
  isIdVerified: true,
};

function check(isRight: boolean, problem: string): void {
  if (!isRight) throw new Error(problem);
}

/** Every file the database keeps, the one for unfinished saves too. */
async function checkNothingIsReadable({ folder }: Store): Promise<void> {
  const files = folder.list().filter((entry) => entry instanceof File);
  check(files.length > 0, "no file");
  for (const file of files) {
    const text = String.fromCharCode(...(await file.bytes()).slice(0, 60_000));
    const isReadable = text.includes("SQLite format") || text.includes("north fence");
    check(!isReadable, `${file.name} is readable`);
  }
}

/** What a screen loaded last time is still here after a restart, and can be saved over. */
async function checkAnswers(store: Store, isNew: boolean): Promise<void> {
  const readTown = async () => {
    const saved = await readAnswer(store, question);
    return (saved?.data as typeof answer | undefined)?.town;
  };
  await forgetOldAnswers(store);
  check((await readTown()) === (isNew ? undefined : words), "not the answer from last time");
  for (const town of ["Boise", words]) {
    const now = new Date();
    const given = { data: { ...answer, town }, savedAt: now, openedAt: now.getTime() };
    check(await saveAnswer(store, question, given), "the answer was not saved");
    check((await readTown()) === town, "not the answer just saved");
  }
}

/** An end key is still here until the server has it. */
async function checkEndKeys(): Promise<void> {
  const saved = await readSaved();
  // The phone has one place for the key in use. Using it now would sign this person out.
  if (saved && "session" in saved) return;
  await keepEndKey("made up");
  await endLater();
  check((await readKeysToEnd()).includes("made up"), "the end key was lost");
  await removeKeyToEnd("made up");
  check(!(await readKeysToEnd()).includes("made up"), "the end key stayed");
}

/** The first time the app opens it saves. The next time it looks for what it saved. */
async function checkStore(): Promise<"new" | "kept"> {
  const people = createPeopleStore(async ({ read }) => (await read(all)).length);
  const openFor = async (accountId: string) => {
    const opened = await people.open(accountId);
    if (!opened.ok) throw new Error(`could not open, ${opened.why}: ${String(opened.cause)}`);
    return opened.store;
  };

  await people.tidy(pat);
  const first = await openFor(pat);
  const isNew = (await first.read(all)).length === 0;
  if (isNew) await first.write(({ run }) => run(add, words));
  await checkAnswers(first, isNew);
  await checkNothingIsReadable(first);

  const other = await openFor(visitor);
  check((await other.read(all)).length === 0, "someone else sees Pat's things");
  check((await readAnswer(other, question)) === null, "someone else sees Pat's answer");
  await people.wipe(visitor);
  check(!other.folder.exists, "signing out left the folder");

  const again = await openFor(pat);
  check((await again.read(all))[0]?.value === words, "not what was saved");
  await people.lock();
  await checkNothingIsReadable(again);
  const forced = await openDatabase(again.folder.uri, "ab".repeat(32), steps).catch(() => null);
  check(forced === null, "the wrong key opened it");

  await checkEndKeys();
  return isNew ? "new" : "kept";
}

const checked = checkStore().catch((error: unknown) => `failed: ${String(error)}`);

/** Done once the check is over, so the app may use the phone's one list of keys. It needs no signal. */
export const storeIsFree = checked.then(() => null);

/** Done once the run was told, or could not be. */
export const storeWasChecked = checked
  .then((found) =>
    fetch(`${serverUrl}/journey/store/${encodeURIComponent(found)}`, {
      headers: { "x-questing-app-commit": commit },
    }),
  )
  .catch(() => null); // No signal, so the run hears nothing this time.
