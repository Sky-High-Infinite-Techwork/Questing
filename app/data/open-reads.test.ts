// Runs loading and saving on real databases, with a stand-in server.
import type { ActionName } from "../actions/contracts";
import { createFakeServer, type FakeServer, refusal } from "../outbox/fake-server";
import { createPeopleStore, type PeopleStore } from "../store/people-store";
import { inputText } from "./answers";
import { openReads, type Read, type Reads } from "./open-reads";
import { savedLimits } from "./reads";

jest.mock("expo-sqlite", () => jest.requireActual<object>("../store/fake-sqlite"));
jest.mock("expo-secure-store", () => jest.requireActual<object>("../store/fake-secure-store"));
jest.mock("expo-file-system", () => jest.requireActual<object>("../store/fake-files"));
jest.mock("expo-crypto", () => ({
  getRandomBytesAsync: (size: number) => Promise.resolve(new Uint8Array(size).fill(7)),
}));

const DAY = 24 * 60 * 60 * 1000;
const MEGABYTE = 1024 * 1024;
const fence = "11111111-1111-4111-8111-111111111111";
const lawn = "22222222-2222-4222-8222-222222222222";
const account = {
  accountId: fence,
  firstName: "Pat",
  town: "Boise",
  findsWork: true,
  postsQuests: false,
  isIdVerified: true,
};
const quest = {
  questId: fence,
  status: "booked",
  kind: "paid",
  pay: { cents: 9000, unit: "job" },
  title: "Mend the fence",
  description: "",
  jobType: "Fencing",
  startsAt: "2027-01-04T19:00:00Z",
  endsAt: "2027-01-04T21:00:00Z",
  hiring: { mode: "apply", counterOffersAllowed: false },
  repeats: null,
  proof: { photos: true, video: false, note: false },
  idVerifiedOnly: false,
  needsCheck: false,
  materials: "none",
  workerMaterialsAllowed: false,
  tools: [],
  dontShowcase: false,
  town: "Boise",
  roughSpot: { latitude: 43.6, longitude: -116.2 },
  exactPlace: {
    address: "12 Alder Lane",
    town: "Boise",
    state: "ID",
    latitude: 43.61,
    longitude: -116.21,
  },
  posterId: lawn,
  posterFirstName: "Dana",
  posterIdVerified: true,
};

let server: FakeServer;
let people: PeopleStore;
let person = 0;
let pat: string;
let sam: string;
const ended = jest.fn();
const tooOld = jest.fn();

beforeEach(() => {
  server = createFakeServer();
  jest.spyOn(globalThis, "fetch").mockImplementation(server.fetch as typeof fetch);
  people = createPeopleStore(() => Promise.resolve(0));
  person += 1;
  pat = `pat-${String(person)}`;
  sam = `sam-${String(person)}`;
});

afterEach(async () => {
  await people.lock();
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

const storeOf = async (accountId: string) => {
  const opened = await people.open(accountId);
  if (!opened.ok) throw opened.cause;
  return opened.store;
};

const readsOf = async (accountId: string) =>
  openReads({
    store: await storeOf(accountId),
    signIn: { accountId, token: `${accountId}-token` },
    serverUrl: server.address,
    onSignInEnded: ended,
    onUpdateNeeded: tooOld,
  });

/** Opens it as a screen does, and keeps everything it showed. */
function open(reads: Reads, name: ActionName, input: object) {
  const text = inputText(name, input);
  const shown: Read<unknown>[] = [];
  const close = reads.watch(name, text, () => shown.push(reads.look(name, text)));
  return {
    shown,
    close,
    load: async () => {
      await reads.load(name, text);
      return reads.look(name, text);
    },
  };
}

const says = (data: object) => {
  server.says({ ok: true, data });
};

async function untilAsked() {
  while (server.asked.length === 0) await Promise.resolve();
}

/** Loads and saves one answer, and leaves the screen. */
async function save(reads: Reads, name: ActionName, input: object, data: object) {
  says(data);
  const screen = open(reads, name, input);
  expect(await screen.load()).toMatchObject({ status: "ready", update: null });
  screen.close();
}

test("a first load shows loading, then the answer", async () => {
  says(account);
  const home = open(await readsOf(pat), "loadMyAccount", {});
  await home.load();
  expect(home.shown).toMatchObject([
    { status: "loading" },
    { status: "ready", data: account, update: null },
  ]);
});

test("after closing the app, the saved answer shows with no signal, and says how old it is", async () => {
  const start = Date.now();
  await save(await readsOf(pat), "loadMyAccount", {}, account);
  await people.lock();

  jest.spyOn(Date, "now").mockReturnValue(start + 3 * DAY);
  server.hasSignal = false;
  const home = open(await readsOf(pat), "loadMyAccount", {});
  expect(await home.load()).toMatchObject({ data: account, update: "noSignal" });
  expect(home.shown.map((read) => read.status === "ready" && read.update)).toEqual([
    null,
    "updating",
    "noSignal",
  ]);
  const [first] = home.shown;
  expect(first?.status === "ready" && first.savedAt?.getTime()).toBeLessThan(start + DAY);
});

test("no signal, a server error and too many tries keep the old answer", async () => {
  const reads = await readsOf(pat);
  await save(reads, "loadMyAccount", {}, account);
  const home = open(reads, "loadMyAccount", {});
  for (const code of ["server_error", "too_many_tries"]) {
    server.says(refusal(code));
    expect(await home.load()).toMatchObject({ status: "ready", data: account, update: "failed" });
  }
  server.hasSignal = false;
  expect(await home.load()).toMatchObject({ status: "ready", data: account, update: "noSignal" });
});

test("nothing saved, an empty answer and a failure are three different things", async () => {
  const input = { show: "active", cursor: null };
  const list = open(await readsOf(pat), "listMyPosts", input);
  server.says(refusal("server_error"));
  expect(await list.load()).toEqual({ status: "failed", why: "failed" });
  server.hasSignal = false;
  expect(await list.load()).toEqual({ status: "failed", why: "noSignal" });
  server.hasSignal = true;
  says({ posts: [], nextCursor: null });
  expect(await list.load()).toMatchObject({ status: "ready", data: { posts: [] } });
});

test.each(["not_found", "not_allowed"])(
  "%s takes the saved address off the phone",
  async (code) => {
    const reads = await readsOf(pat);
    await save(reads, "loadQuest", { questId: fence }, quest);
    const store = await storeOf(pat);
    const [row] = await store.read("SELECT value FROM answers");
    expect(row?.value).toContain("12 Alder Lane");

    const screen = open(reads, "loadQuest", { questId: fence });
    server.says(refusal(code, "This quest is gone."));
    const gone = { status: "gone", message: "This quest is gone." };
    expect(await screen.load()).toEqual(gone);
    expect(await store.read("SELECT * FROM answers")).toEqual([]);
    server.hasSignal = false;
    expect(await screen.load()).toEqual(gone);
  },
);

test("someone else on the same phone sees nothing, and the first person's is still there", async () => {
  await save(await readsOf(pat), "loadMyAccount", {}, account);
  server.hasSignal = false;
  const sams = open(await readsOf(sam), "loadMyAccount", {});
  expect(await sams.load()).toEqual({ status: "failed", why: "noSignal" });
  const pats = open(await readsOf(pat), "loadMyAccount", {});
  expect(await pats.load()).toMatchObject({ data: account });
});

test("an answer that arrives after the person changed is dropped", async () => {
  const pats = await readsOf(pat);
  says(account);
  server.holds = true;
  const home = open(pats, "loadMyAccount", {});
  const late = home.load();
  await untilAsked();
  pats.close();
  const samsStore = await storeOf(sam);
  server.letGo();
  expect(await late).toEqual({ status: "loading" });
  expect(await samsStore.read("SELECT * FROM answers")).toEqual([]);
  expect(await (await storeOf(pat)).read("SELECT * FROM answers")).toEqual([]);
  expect(server.asked[0]?.token).toBe(`Bearer ${pat}-token`);
});

test.each([{ ok: true, data: account }, refusal("not_signed_in")])(
  "after closing, a late answer saves nothing and ends no newer sign-in",
  async (answer) => {
    const reads = await readsOf(pat);
    server.says(answer);
    server.holds = true;
    const late = open(reads, "loadMyAccount", {}).load();
    await untilAsked();
    reads.close();
    server.letGo();
    await late;
    expect(await (await storeOf(pat)).read("SELECT * FROM answers")).toEqual([]);
    expect(ended).not.toHaveBeenCalled();
  },
);

test("a store and a sign-in of two people are refused", async () => {
  const store = await storeOf(pat);
  const signIn = { accountId: sam, token: "sam-token" };
  const setup = { store, signIn, serverUrl: "", onSignInEnded: ended, onUpdateNeeded: tooOld };
  expect(() => openReads(setup)).toThrow("same person");
});

test("a read that isn't listed shows, and is never saved", async () => {
  says({ checkUrl: "https://id.example/private" });
  const screen = open(await readsOf(pat), "startIdCheck", {});
  const shown = await screen.load();
  expect(shown).toMatchObject({ status: "ready", data: {} });
  expect(shown).not.toHaveProperty("savedAt");
  expect(await (await storeOf(pat)).read("SELECT * FROM answers")).toEqual([]);
});

test("a full phone shows the fresh answer, and doesn't say it is saved", async () => {
  const store = await storeOf(pat);
  const full = () => Promise.reject(new Error("Error code 13: database or disk is full"));
  const reads = openReads({
    store: { ...store, write: full },
    signIn: { accountId: pat, token: "pat-token" },
    serverUrl: server.address,
    onSignInEnded: ended,
    onUpdateNeeded: tooOld,
  });
  says(account);
  const shown = await open(reads, "loadMyAccount", {}).load();
  expect(shown).toEqual({ status: "ready", data: account, update: null });
});

test("a saved answer that no longer fits the contract is not shown", async () => {
  await save(await readsOf(pat), "loadMyAccount", {}, account);
  await (await storeOf(pat)).write(({ run }) => run("UPDATE answers SET value = '{\"town\":1}'"));
  server.hasSignal = false;
  const home = open(await readsOf(pat), "loadMyAccount", {});
  expect(await home.load()).toEqual({ status: "failed", why: "noSignal" });
});

test("answers go 30 days after they were last opened", async () => {
  const start = Date.now();
  const now = jest.spyOn(Date, "now");
  const reads = await readsOf(pat);
  await save(reads, "loadMyAccount", {}, account);
  await save(reads, "loadQuest", { questId: fence }, quest);
  now.mockReturnValue(start + 20 * DAY);
  open(reads, "loadMyAccount", {}).close();
  now.mockReturnValue(start + 31 * DAY);
  server.hasSignal = false;
  expect(await open(reads, "loadQuest", { questId: fence }).load()).toMatchObject({
    status: "failed",
  });
  expect(await open(reads, "loadMyAccount", {}).load()).toMatchObject({ data: account });
});

test("opening the store deletes what is too old, and reads that are no longer listed", async () => {
  const store = await storeOf(pat);
  const add = "INSERT INTO answers VALUES (?, '{}', 0, ?, 2, '{}')";
  await store.write(async ({ run }) => {
    await run(add, "loadQuest", Date.now() - 31 * DAY);
    await run(add, "loadMyPost", Date.now() - 29 * DAY);
    await run(add, "aReadFromLongAgo", Date.now());
  });
  await readsOf(pat);
  expect(await store.read("SELECT name FROM answers")).toEqual([{ name: "loadMyPost" }]);
});

test("past 50 MB the ones opened longest ago go, and things waiting to send stay", async () => {
  const store = await storeOf(pat);
  const reads = await readsOf(pat);
  const add = "INSERT INTO answers VALUES ('loadQuest', ?, 0, ?, ?, '{}')";
  await store.write(async ({ run }) => {
    await run(add, "oldest", Date.now() - 3 * DAY, 1);
    await run(add, "older", Date.now() - 2 * DAY, 26 * MEGABYTE);
    await run(add, "newer", Date.now() - DAY, 24 * MEGABYTE);
    await run(`INSERT INTO outbox VALUES
      (1, 'id', 'saveQuest', '{}', '', NULL, '{}', '[]', 0, 0, 'waiting', '', 0, 0)`);
  });
  await save(reads, "loadMyAccount", {}, account);
  const left = await store.read("SELECT input FROM answers ORDER BY opened_at");
  expect(left).toEqual([{ input: "newer" }, { input: "{}" }]);
  expect(await store.read("SELECT id FROM outbox")).toHaveLength(1);
});

test("a read with its own space doesn't use up the others'", async () => {
  const limits = savedLimits as Map<string, { days: number; megabytes?: number }>;
  const usual = limits.get("loadQuest") ?? { days: 0 };
  limits.set("loadQuest", { days: 30, megabytes: 1 });
  try {
    const store = await storeOf(pat);
    const add = "INSERT INTO answers VALUES (?, 'old', 0, 1, ?, '{}')";
    const reads = await readsOf(pat);
    await store.read("SELECT 1"); // The clean-up at the start is over.
    await store.write(async ({ run }) => {
      await run(add, "loadQuest", MEGABYTE);
      await run(add, "loadMyPost", 49 * MEGABYTE);
    });
    await save(reads, "loadQuest", { questId: fence }, quest);
    const left = await store.read(
      "SELECT name, input = 'old' AS is_old FROM answers ORDER BY name",
    );
    expect(left).toEqual([
      { name: "loadMyPost", is_old: 1 },
      { name: "loadQuest", is_old: 0 },
    ]);
  } finally {
    limits.set("loadQuest", usual);
  }
});

test("two screens with the same read ask once, whatever order the input is in", async () => {
  const reads = await readsOf(pat);
  says({ posts: [], nextCursor: null });
  const one = open(reads, "listMyPosts", { show: "active", cursor: null });
  const other = open(reads, "listMyPosts", { cursor: null, show: "active" });
  const [first, second] = await Promise.all([one.load(), other.load()]);
  expect(first).toBe(second);
  expect(server.asked).toHaveLength(1);
});

test("a refresh loads saved answers of that quest and lists, and no other quest's", async () => {
  const reads = await readsOf(pat);
  await save(reads, "loadQuest", { questId: fence }, quest);
  await save(reads, "loadQuest", { questId: lawn }, { ...quest, questId: lawn });
  await save(reads, "loadMyAccount", {}, account);
  server.asked = [];
  says({ ...quest, title: "Mend the gate" });
  says(account);
  await reads.refresh(["loadQuest", "loadMyAccount"], fence);
  expect(server.asked.map(({ name, input }) => [name, input])).toEqual([
    ["loadQuest", { questId: fence }],
    ["loadMyAccount", {}],
  ]);
  server.hasSignal = false;
  const screen = open(reads, "loadQuest", { questId: fence });
  expect(await screen.load()).toMatchObject({ data: { title: "Mend the gate" } });
});

test("a refresh asks again when an older question is still on its way", async () => {
  const reads = await readsOf(pat);
  const home = open(reads, "loadMyAccount", {});
  server.holds = true;
  says(account);
  says({ ...account, town: "Nampa" });
  const before = home.load();
  await untilAsked();
  const after = reads.refresh(["loadMyAccount"]);
  server.letGo();
  await Promise.all([before, after]);
  expect(reads.look("loadMyAccount", "{}")).toMatchObject({ data: { town: "Nampa" } });
});

test("a refresh rejects while it may still work later, and not after a clear no", async () => {
  const reads = await readsOf(pat);
  await save(reads, "loadQuest", { questId: fence }, quest);
  server.says(refusal("server_error"));
  await expect(reads.refresh(["loadQuest"])).rejects.toThrow("again");
  server.hasSignal = false;
  await expect(reads.refresh(["loadQuest"])).rejects.toThrow("again");
  server.hasSignal = true;
  server.says(refusal("bad_input"), refusal("not_found"));
  await reads.refresh(["loadQuest"]);
  await reads.refresh(["loadQuest"]);
  await reads.refresh(["loadQuest"]); // Nothing is saved any more, so nothing is asked.
  expect(server.asked).toHaveLength(4);
});

test.each([
  ["not_signed_in", ended],
  ["update_needed", tooOld],
])("%s keeps what is saved, and stops asking", async (code, told) => {
  const reads = await readsOf(pat);
  await save(reads, "loadMyAccount", {}, account);
  const home = open(reads, "loadMyAccount", {});
  server.says(refusal(code));
  expect(await home.load()).toMatchObject({ data: account, update: "failed" });
  await home.load();
  expect(told).toHaveBeenCalledTimes(1);
  expect(server.asked).toHaveLength(2);
  expect(await (await storeOf(pat)).read("SELECT name FROM answers")).toHaveLength(1);
});
