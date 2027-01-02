// Photos people send: a private link to send one, the check it must pass, and who may open it.
// Another section uses a file only through checkArrived and then takeFile.
import { randomUUID } from "node:crypto";

import type { ActionResult } from "@questing/shared/action";
import * as contracts from "@questing/shared/actions/files";
import { withoutHiddenDetails } from "@questing/shared/photo";

import type {
  ContentCheck,
  Prisma,
  PrismaClient,
  StoredFile,
} from "../../prisma/generated/client.ts";
import { describeSafely } from "../actions/describe-safely.ts";
import { registerActions } from "../actions/handlers.ts";
import { refuse } from "../actions/refuse.ts";
import { inTransaction } from "../actions/repeat/request.ts";
import type { JobKind } from "../jobs/run-jobs.ts";
import { schedule } from "../jobs/schedule.ts";
import type { FileOpener, Services } from "../services/slots.ts";

const hour = 60 * 60_000;
const linkMs = hour;
const keepUnusedMs = 7 * 24 * hour;

/**
 * Says whether someone may open a file. The section that a file belongs to has one, and it says no
 * to every file that isn't the section's own. A file that no rule allows opens only for its owner.
 */
export type OpenRule = (file: StoredFile, accountId: string) => Promise<boolean>;

export interface FileSetup {
  readonly db: PrismaClient;
  /** Undefined where no store is set up. Nothing can be sent or opened there. */
  readonly store: Services["files"] | undefined;
  readonly clock: () => Date;
}

export function fileActions({
  db,
  store,
  clock,
  openRules,
}: FileSetup & { readonly openRules: readonly OpenRule[] }) {
  return registerActions(contracts, {
    startUpload: {
      who: "signed_in",
      kind: "safe",
      run: async ({ questId, file }, { accountId }) => {
        // Nothing here can prove a video is clean yet, so none is taken.
        const contentType = contracts.photoType.safeParse(file.contentType).data;
        if (!contentType) return refuse("bad_input");
        if (questId !== null && !(await isOnQuest(db, questId, accountId))) {
          return refuse("not_found");
        }
        const storageKey = randomUUID();
        const expiresAt = new Date(clock().getTime() + linkMs);
        const link = await askStore(store, (each) =>
          each.linkToSend(storageKey, contentType, expiresAt),
        );
        if (!link) return cannotSend;
        const { id } = await db.storedFile.create({
          data: {
            ownerId: accountId,
            questId,
            storageKey,
            contentType,
            sizeBytes: file.sizeBytes,
            createdAt: clock(),
          },
          select: { id: true },
        });
        const data = { fileId: id, uploadUrl: link.url, uploadHeaders: { ...link.headers } };
        return { ok: true, data: { ...data, expiresAt: expiresAt.toISOString() } };
      },
    },
    openFile: {
      who: "signed_in",
      kind: "read",
      run: async ({ fileId }, { accountId }) => {
        const file = await db.storedFile.findUnique({
          where: { id: fileId, arrivedAt: { not: null } },
          include: { contentCheck: { select: photoAnswer } },
        });
        const opener = file && (await findOpener(file, accountId, openRules));
        if (!opener) return refuse("not_found");
        const expiresAt = new Date(clock().getTime() + linkMs);
        const openUrl = await askStore(store, (each) =>
          each.linkToOpen(file.storageKey, expiresAt, opener),
        );
        if (!openUrl) return cannotOpen;
        const contentType = contracts.photoType.parse(file.contentType);
        return { ok: true, data: { contentType, openUrl, expiresAt: expiresAt.toISOString() } };
      },
    },
  });
}

const cannotSend = {
  ok: false,
  code: "provider_unavailable",
  message: "Photos can't be sent right now. Try again in a few minutes.",
} satisfies ActionResult<typeof contracts.startUpload>;

const cannotOpen = {
  ...cannotSend,
  message: "This photo can't be opened right now. Try again in a few minutes.",
} satisfies ActionResult<typeof contracts.openFile>;

/** What a section answers when checkArrived or takeFile says no. The phone then sends it again. */
export const fileMissing = {
  ok: false,
  code: "file_missing",
  message: "That photo didn't get here. Try sending it again.",
} as const;

async function isOnQuest(db: PrismaClient, questId: string, accountId: string): Promise<boolean> {
  const count = await db.quest.count({
    where: { id: questId, OR: [{ posterId: accountId }, { hiredWorkerId: accountId }] },
  });
  return count === 1;
}

/** Null when this person may not open it. */
async function findOpener(
  { contentCheck, ...file }: StoredFile & { readonly contentCheck: PhotoAnswer | null },
  accountId: string,
  openRules: readonly OpenRule[],
): Promise<FileOpener | null> {
  const opener = file.ownerId === accountId ? "owner" : "other";
  if (isShut(contentCheck, opener)) return null;
  if (opener === "owner") return opener;
  for (const allows of openRules) if (await allows(file, accountId)) return opener;
  return null;
}

/**
 * Whether an admin's hold or an urgent mark shuts a photo. A held one is for admins only, so it is
 * shut for its owner too. Ask it when a link is made, and again each time one is opened.
 */
export function isShut(
  saved: Pick<ContentCheck, "urgent" | "heldAt"> | null,
  opener: FileOpener,
): boolean {
  return saved !== null && (saved.heldAt !== null || (saved.urgent && opener !== "owner"));
}

/** Null when the store is missing or doesn't answer. */
async function askStore<Answer>(
  store: FileSetup["store"],
  ask: (store: Services["files"]) => Promise<Answer>,
): Promise<Answer | null> {
  if (!store) return null;
  try {
    return await ask(store);
  } catch (error) {
    console.error(`The file store failed: ${describeSafely(error)}`);
    return null;
  }
}

/**
 * Looks at the stored file itself. A section calls it in its `before` step, and refuses with
 * fileMissing when it says false. A file that isn't what the phone said, or that still has hidden
 * details, is deleted, so nobody can ever open it. It throws when the store doesn't answer.
 */
export async function checkArrived(
  { db, store, clock }: FileSetup,
  { fileId, ownerId }: { readonly fileId: string; readonly ownerId: string },
): Promise<boolean> {
  const file = await db.storedFile.findUnique({ where: { id: fileId, ownerId } });
  if (!file) return false;
  if (file.arrivedAt) return true;
  if (!store) throw new Error("There is no file store");
  const content = await store.read(file.storageKey);
  if (!content) return false;
  if (content.length === file.sizeBytes && isCleanPhoto(content)) {
    const { count } = await db.storedFile.updateMany({
      where: { id: fileId },
      data: { arrivedAt: clock() },
    });
    return count === 1;
  }
  await inTransaction(db, async (tx) => {
    const { count } = await tx.storedFile.deleteMany({ where: { id: fileId, arrivedAt: null } });
    if (count === 1) await deleteSoon(tx, file.storageKey, clock());
  });
  return false;
}

function isCleanPhoto(content: Uint8Array): boolean {
  return withoutHiddenDetails(content)?.length === content.length;
}

/** What decides if a photo may be used. Read it with readStanding. */
export const photoAnswer = { answer: true, letUp: true, urgent: true, heldAt: true } as const;
type PhotoAnswer = Pick<ContentCheck, keyof typeof photoAnswer>;

/**
 * What the saved answer means. A hold or an urgent mark comes first, then an admin's answer, then the
 * check's. An "unchecked" photo may still be checked. A "stopped" one is never sent out again.
 */
export function readStanding(
  saved: (Omit<PhotoAnswer, "heldAt"> & { readonly heldAt: Date | string | null }) | null,
): "unchecked" | "passed" | "stopped" {
  if (saved?.urgent || saved?.heldAt) return "stopped";
  if (saved && saved.letUp !== null) return saved.letUp ? "passed" : "stopped";
  if (!saved?.answer) return "unchecked";
  return saved.answer === "fine" ? "passed" : "stopped";
}

/** The same as a "passed" standing, for a query. A test compares the two over every saved answer. */
const passed = {
  urgent: false,
  heldAt: null,
  OR: [{ letUp: true }, { letUp: null, answer: "fine" }],
} satisfies Prisma.ContentCheckWhereInput;

/**
 * What the section knows about the check on photos. "must_have_passed" refuses a photo that hasn't
 * passed, so a section that forgets to ask can't show one. "checked_after" is for what is always
 * accepted, such as evidence: show it only the way its answer allows. "not_checked" is for what only
 * admins see, or what already passed somewhere else.
 */
type PhotoCheck = "must_have_passed" | "checked_after" | "not_checked";

/**
 * The one way to use a file, in the transaction that saves what uses it. False when it isn't this
 * person's, isn't for this quest, isn't a kind the section takes, hasn't passed checkArrived, or
 * hasn't passed the check on photos when it must. Using it again is fine, like when someone edits a post and keeps its photo.
 */
export async function takeFile(
  tx: Prisma.TransactionClient,
  {
    now,
    contentTypes,
    check,
    ...file
  }: {
    readonly id: string;
    readonly ownerId: string;
    readonly questId: string | null;
    readonly contentTypes: readonly string[];
    readonly check: PhotoCheck;
    readonly now: Date;
  },
): Promise<boolean> {
  const { count } = await tx.storedFile.updateMany({
    where: {
      ...file,
      contentType: { in: [...contentTypes] },
      arrivedAt: { not: null },
      ...(check === "must_have_passed" && { contentCheck: { is: passed } }),
    },
    data: { usedAt: now },
  });
  return count === 1;
}

/** The file goes only after its row is gone for good, so a used one can never lose its file. */
function deleteSoon(tx: Prisma.TransactionClient, storageKey: string, now: Date): Promise<void> {
  return schedule(tx, { kind: "delete_file", key: storageKey, runAt: now });
}

export function fileJobs({ db, store, clock }: FileSetup) {
  return {
    delete_file: {
      run: async (storageKey) => {
        if (!store) throw new Error("There is no file store");
        await store.delete(storageKey);
      },
    },
    delete_unused_files: {
      every: hour,
      run: async () => {
        const before = new Date(clock().getTime() - keepUnusedMs);
        await inTransaction(db, async (tx) => {
          // A photo that waits, was refused, is urgent or is held stays, because an admin may still need it.
          // Its own delete comes with the check on words and photos.
          const unused = await tx.$queryRaw<Pick<StoredFile, "id" | "storageKey">[]>`
            SELECT "id", "storageKey" FROM "StoredFile"
            WHERE "usedAt" IS NULL AND "createdAt" < ${before}::timestamptz
              AND NOT EXISTS (
                SELECT 1 FROM "ContentCheck"
                WHERE "fileId" = "StoredFile"."id"
                  AND (
                    "answer" IS DISTINCT FROM 'fine' OR "letUp" IS FALSE OR "urgent"
                    OR "heldAt" IS NOT NULL
                  )
              )
            LIMIT 200
            FOR UPDATE SKIP LOCKED`;
          const ids = unused.map(({ id }) => id);
          // A photo can't go while its answer points to it, so the fine ones go first.
          await tx.contentCheck.deleteMany({
            where: { ...passed, fileId: { in: ids }, answer: "fine" },
          });
          await tx.storedFile.deleteMany({ where: { id: { in: ids } } });
          for (const { storageKey } of unused) await deleteSoon(tx, storageKey, clock());
        });
      },
    },
  } satisfies Record<string, JobKind>;
}
