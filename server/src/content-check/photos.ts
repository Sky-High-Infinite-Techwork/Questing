// The check on one photo, and what stops a photo from ever going out a second time.
import sharp from "sharp";

import type { Prisma } from "../../prisma/generated/client.ts";
import { inTransaction } from "../actions/repeat/request.ts";
import { fileMissing, readStanding } from "../files/files.ts";
import { type Answer, fine, type From, waiting } from "./answers.ts";
import { type Place, withPlaces } from "./hourly-limit.ts";
import { type Look, look, type Photo } from "./look.ts";
import { markPhoto } from "./marks.ts";
import { judgePhoto, rulesVersion } from "./rules.ts";
import { askService, type ContentCheckSetup, type Deadline } from "./service.ts";

/** The service sees a smaller copy. Finer details don't change its answer. */
const longestSide = 1024;
/** A phone's largest photo is about 50 million. A small file can claim far more and fill the memory. */
const mostPixels = 60_000_000;

/** Throws when it can't be sure. None of these photos has an answer yet. */
export async function checkPhotos(
  setup: ContentCheckSetup,
  from: From,
  photos: readonly Photo[],
  deadline: Deadline,
): Promise<Answer<"photo_not_allowed" | "file_missing">> {
  // All of them must fit in the hour before the first one goes out.
  const places = { accountId: from.accountId, count: photos.length, deadline };
  const checks = await withPlaces(setup, places, (takePlace) =>
    // Each photo has the deadline to itself, so a silent one can't hide what another one said.
    Promise.allSettled(
      photos.map((photo) => deadline.within(checkOne(setup, from, photo, takePlace, deadline))),
    ),
  );
  const answers = checks.flatMap((each) => (each.status === "fulfilled" ? [each.value] : []));
  // One clear no is an answer, even when another photo got none.
  const no = answers.find(({ answer }) => answer === "refused");
  if (no) return no;
  const held = answers.find(({ answer }) => answer === "waiting");
  if (held) return held;
  const failed = checks.find((each) => each.status === "rejected");
  if (failed) throw failed.reason;
  return fine;
}

/**
 * The saved answer is what takeFile goes by, so it decides here too. It can change while this waits:
 * an admin may hold the photo, or a second tap may check it first.
 */
async function checkOne(
  setup: ContentCheckSetup,
  from: From,
  { id, storageKey }: Photo,
  takePlace: () => Promise<Place | null>,
  deadline: Deadline,
): Promise<Answer<"photo_not_allowed" | "file_missing">> {
  const { accountId } = from;
  const content = await readPhoto(setup, storageKey);
  const fileMark = markPhoto(content);
  const lookUp = async () =>
    readKnown(await look(setup, accountId, { fileIds: [id], fileMark }), setup.clock());
  const save = async (found: Found) => {
    // Saved at once, so a later try doesn't send it again.
    await savePhoto(setup, { ...from, fileId: id, fileMark }, found, deadline);
    const after = await look(setup, accountId, { fileIds: [id] });
    if (after.refusal) return after.refusal;
    if (after.unchecked.length === 0) return fine;
    throw new Error("The answer on a photo wasn't saved");
  };

  const before = await lookUp();
  if (before) return "found" in before ? save(before.found) : before;
  const place = await takePlace();
  if (!place) return waiting("not_checked_yet");
  const copy = await shrink(content);
  if (!copy) return { answer: "refused", failure: fileMissing };

  // Anything may have changed since the first look, so it is asked again right before the call.
  const known = await lookUp();
  if (known) return "found" in known ? save(known.found) : known;
  const { answer, reason } = await askService(setup, { place, what: "photo", deadline }, async () =>
    judgePhoto(await setup.moderation.scorePhoto(copy)),
  );
  return save({ answer, reason, rulesVersion, answeredAt: setup.clock() });
}

/** What is known without asking the service. Null when only the service can tell, and it may be asked. */
function readKnown(
  now: Look,
  today: Date,
): Answer<"photo_not_allowed" | "file_missing"> | { readonly found: Found } | null {
  if (now.refusal) return now.refusal;
  if (now.unchecked.length === 0) return fine;
  const found = answerOfSame(now, today);
  if (found) return { found };
  return now.isAgreed ? null : waiting("check_not_agreed");
}

type Found = Pick<
  Prisma.ContentCheckUncheckedCreateInput,
  "answer" | "reason" | "rulesVersion" | "answeredAt"
>;

const photoNo = { answer: "no", reason: "photo_not_allowed" } as const;

/** What an earlier answer about the very same photo says about this one. Null when it says nothing. */
function answerOfSame({ samePhoto }: Look, now: Date): Found | null {
  const today = { rulesVersion, answeredAt: now };
  if (samePhoto.some(({ urgent, heldAt }) => urgent || heldAt)) return { ...photoNo, ...today };
  if (samePhoto.some(({ letUp }) => letUp)) return { answer: "fine", reason: null, ...today };
  const no = samePhoto.find((saved) => readStanding(saved) === "stopped");
  if (!no) return null;
  // It keeps its day, so sending the photo again doesn't make a no last longer.
  return { ...photoNo, ...today, ...(no.answeredAt && { answeredAt: new Date(no.answeredAt) }) };
}

/**
 * The photos that came with words about a child and sex. They never go out, not even again. This runs
 * to its end also when the time is up, because the words are refused already.
 */
export async function stopPhotos(
  setup: ContentCheckSetup,
  from: From,
  photos: readonly Photo[],
  deadline: Deadline,
): Promise<void> {
  const now = setup.clock();
  await Promise.all(
    photos.map(async ({ id, storageKey }) => {
      const reading = deadline.within(readPhoto(setup, storageKey));
      const fileMark = await reading.then(markPhoto, () => null);
      // Without its fingerprint this one file is still stopped, and another copy of it isn't.
      if (!fileMark) console.error("A photo beside urgent words has no fingerprint");
      const stopped = {
        ...photoNo,
        urgent: true,
        rulesVersion,
        answeredAt: now,
        ...(fileMark && { fileMark }),
      };
      await inTransaction(setup.db, async (tx) => {
        if (fileMark) await lockPhoto(tx, fileMark);
        await tx.contentCheck.upsert({
          where: { fileId: id },
          create: { ...from, fileId: id, createdAt: now, ...stopped },
          update: stopped,
        });
      });
    }),
  );
}

async function readPhoto({ store }: ContentCheckSetup, storageKey: string): Promise<Uint8Array> {
  if (!store) throw new Error("There is no file store");
  const photo = await store.read(storageKey);
  if (!photo) throw new Error("The store has lost a photo");
  return photo;
}

/** Null when it can't be opened or is far too large, so the phone is asked for it again. */
async function shrink(photo: Uint8Array): Promise<Uint8Array | null> {
  try {
    return await sharp(photo, { limitInputPixels: mostPixels })
      .resize({ width: longestSide, height: longestSide, fit: "inside", withoutEnlargement: true })
      // A see-through picture would turn black, and hide what is on it.
      .flatten({ background: "white" })
      .jpeg({ quality: 85 })
      .toBuffer();
  } catch {
    // What went wrong can name parts of the photo, so it stays out of the log.
    console.error("A photo can't be opened for the check");
    return null;
  }
}

/**
 * Until the transaction ends, no other answer about the very same photo is saved. So a copy can't pass
 * at the moment another one is stopped.
 */
async function lockPhoto(tx: Prisma.TransactionClient, fileMark: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${fileMark}, 0))`;
}

/**
 * Saves it whole or not at all. The database can make a save wait for another one, so the deadline is
 * asked again at the end, and an answer that is late by then is undone.
 */
async function savePhoto(
  { db, clock }: ContentCheckSetup,
  about: From & { readonly fileId: string; readonly fileMark: string },
  found: Found,
  deadline: Deadline,
): Promise<void> {
  const { fileId, fileMark } = about;
  deadline.mustBeOpen();
  await inTransaction(db, async (tx) => {
    await lockPhoto(tx, fileMark);
    const shut = await tx.contentCheck.findFirst({
      where: { fileMark, OR: [{ urgent: true }, { heldAt: { not: null } }] },
      select: { id: true },
    });
    const answered = shut ? { ...found, ...photoNo, urgent: true } : found;
    const { count } = await tx.contentCheck.createMany({
      data: { ...about, ...answered, createdAt: clock() },
      skipDuplicates: true,
    });
    if (count === 0) {
      // There is a row already. Only one that still waits for its answer gets this one.
      await tx.contentCheck.updateMany({
        where: { fileId, answer: null, letUp: null, urgent: false, heldAt: null },
        data: { ...answered, fileMark },
      });
    }
    deadline.mustBeOpen();
  });
}
