// The one place that says what may be sent to the service and what has passed.
import type { ContentCheck, StoredFile } from "../../prisma/generated/client.ts";
import { fileMissing, readStanding } from "../files/files.ts";
import { type Answer, photoRefused } from "./answers.ts";
import {
  agreementVersion,
  type ContentCheckSetup,
  mostChecksAnHour,
  type WaitingCode,
} from "./service.ts";

const hour = 60 * 60_000;

export type Photo = Pick<StoredFile, "id" | "storageKey">;
type Saved = NonNullable<Parameters<typeof readStanding>[0]>;
/** A saved answer about the very same photo. It comes as JSON, so a moment is text. */
type SamePhoto = Saved & { readonly answeredAt: string | null };
type SavedWords = Pick<ContentCheck, "answer" | "reason" | "letUp" | "urgent" | "wordMarks"> & {
  readonly heldAt: string | null;
};

interface LookedAt {
  readonly fileIds: readonly string[];
  /** Also finds the saved answers about the same photo: this person's, and anyone's urgent or held. */
  readonly fileMark?: string;
  /** Also finds this person's saved answers about any box with one of these. */
  readonly wordMarks?: readonly string[];
}

export interface Look {
  /** Set when one of the photos is missing, held, urgent or refused. */
  readonly refusal: Answer<"photo_not_allowed" | "file_missing"> | null;
  readonly photos: readonly Photo[];
  /** The ones that still need an answer. */
  readonly unchecked: readonly Photo[];
  readonly samePhoto: readonly SamePhoto[];
  readonly sameWords: readonly SavedWords[];
  /** Why this person's next calls to the service can't be made. Null when they can. */
  findObstacle(calls: number): WaitingCode | null;
}

/**
 * Everything comes from one question to the database, so it is all true at the same moment. Anything
 * may change after it, so ask again right before every call to the service, with no other wait in
 * between. A change stops the next call, not one that is under way.
 */
export async function look(
  { db, clock, moderation }: ContentCheckSetup,
  accountId: string,
  { fileIds, fileMark, wordMarks = [] }: LookedAt,
): Promise<Look> {
  const anHourAgo = new Date(clock().getTime() - hour);
  // The newest answer about the yes counts. Of two at the very same moment, a no comes first, then
  // the older words.
  const [now] = await db.$queryRaw<[Found]>`
    SELECT
      (
        SELECT "version" FROM "CheckAgreement" WHERE "accountId" = ${accountId}::uuid
        ORDER BY "answeredAt" DESC, "version" ASC NULLS FIRST LIMIT 1
      ) AS "version",
      (
        SELECT count(*)::int FROM "ModerationCall"
        WHERE "accountId" = ${accountId}::uuid AND "answered" AND "calledAt" > ${anHourAgo}::timestamptz
      ) AS "made",
      (
        SELECT json_agg(json_build_object(
          'id', "StoredFile"."id",
          'storageKey', "StoredFile"."storageKey",
          'saved', CASE WHEN "ContentCheck"."id" IS NOT NULL THEN json_build_object(
            'answer', "ContentCheck"."answer",
            'letUp', "ContentCheck"."letUp",
            'urgent', "ContentCheck"."urgent",
            'heldAt', "ContentCheck"."heldAt"
          ) END
        ))
        FROM "StoredFile" LEFT JOIN "ContentCheck" ON "ContentCheck"."fileId" = "StoredFile"."id"
        WHERE "StoredFile"."id" = ANY(${fileIds}::uuid[])
          AND "StoredFile"."ownerId" = ${accountId}::uuid
          AND "StoredFile"."arrivedAt" IS NOT NULL
      ) AS "photos",
      (
        SELECT json_agg(json_build_object(
          'answer', "answer",
          'letUp', "letUp",
          'urgent', "urgent",
          'heldAt', "heldAt",
          'answeredAt', "answeredAt"
        ) ORDER BY "createdAt" DESC)
        FROM "ContentCheck"
        WHERE "fileMark" = ${fileMark ?? null}
          AND ("accountId" = ${accountId}::uuid OR "urgent" OR "heldAt" IS NOT NULL)
      ) AS "samePhoto",
      (
        -- A name that an admin let through is no yes to the same word in a post.
        SELECT json_agg(json_build_object(
          'answer', "answer",
          'reason', "reason",
          'letUp', "letUp",
          'urgent', "urgent",
          'heldAt', "heldAt",
          'wordMarks', "wordMarks"
        ) ORDER BY "createdAt" DESC)
        FROM "ContentCheck"
        WHERE "accountId" = ${accountId}::uuid AND "place" <> 'name'
          AND "wordMarks" && ${wordMarks}::text[]
      ) AS "sameWords"`;
  const photos = now.photos ?? [];
  const standings = photos.map(({ saved }) => readStanding(saved));
  const isMissing = photos.length !== fileIds.length;
  const isAgreed = !moderation.leavesOurServer || now.version === agreementVersion;
  return {
    photos,
    refusal: isMissing
      ? { answer: "refused", failure: fileMissing }
      : standings.includes("stopped")
        ? photoRefused
        : null,
    unchecked: photos.filter((_, index) => standings[index] === "unchecked"),
    samePhoto: now.samePhoto ?? [],
    sameWords: now.sameWords ?? [],
    findObstacle: (calls) => {
      if (!isAgreed) return "check_not_agreed";
      return now.made + calls > mostChecksAnHour ? "not_checked_yet" : null;
    },
  };
}

interface Found {
  readonly version: number | null;
  readonly made: number;
  readonly photos: (Photo & { readonly saved: Saved | null })[] | null;
  readonly samePhoto: SamePhoto[] | null;
  readonly sameWords: SavedWords[] | null;
}
