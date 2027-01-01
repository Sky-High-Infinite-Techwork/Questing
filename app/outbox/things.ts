// The things waiting to send, as rows in the person's own database. Each change here is saved whole
// or not at all, and checks the row first, because it may have been sent or removed a moment ago.
import { randomUUID } from "expo-crypto";
import { z } from "zod";

import type { ActionInput } from "@questing/shared/action";

import type { ActionName, ContractOf } from "../actions/contracts";
import type { Store } from "../store/people-store";
import { isQueuedAction, type OthersDepend, type QueuedAction } from "./kinds";

const HOUR = 60 * 60 * 1000;
/** After this, anything still here asks first. The server remembers a request for 90 days. */
const LONGEST_WAIT = 30 * 24 * HOUR;

const wordsSchema = z.object({
  /** What it is, when the next one waits for it: "Waiting for your video to send first." */
  name: z.string(),
  /** Instead of "Waiting to send.", such as "Waiting to send. Not applied yet." */
  waiting: z.string().exactOptional(),
});

const json = z.string().transform((text, { issues }): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    issues.push({ code: "custom", message: "This isn't JSON.", input: text });
    return z.NEVER;
  }
});

const rowSchema = z
  .object({
    id: z.number(),
    request_id: z.string(),
    action: z.string().refine(isQueuedAction),
    input: json,
    happened_at: z.string(),
    quest_id: z.string().nullable(),
    words: json.pipe(wordsSchema),
    refreshes: json.pipe(z.array(z.custom<ActionName>((name) => typeof name === "string"))),
    ask_at: z.number(),
    /**
     * new: it never left the phone.
     * sent: it may have reached the server, and no final answer came.
     * refused: the server said no, and `reason` says why.
     * done: it went through, and the screens haven't loaded the news yet.
     */
    stage: z.enum(["new", "sent", "refused", "done"]),
    reason: z.string(),
    errors: z.number(),
    sent_files_again: z.number(),
  })
  .transform((row) => ({
    id: row.id,
    requestId: row.request_id,
    action: row.action,
    input: row.input,
    happenedAt: row.happened_at,
    questId: row.quest_id,
    words: row.words,
    refreshes: row.refreshes,
    askAt: row.ask_at,
    stage: row.stage,
    reason: row.reason,
    /** How many times in a row the server slipped. */
    errors: row.errors,
    /** The server said a photo never got there, so they were all sent once more. */
    sentFilesAgain: row.sent_files_again === 1,
  }));

export type Thing = Readonly<z.output<typeof rowSchema>>;
export type Words = z.output<typeof wordsSchema>;

type Database = Pick<Store, "read" | "write">;

interface About {
  /** Things for one quest go one after another. Things about no quest do too, in their own line. */
  readonly questId: string | null;
  readonly words: Words;
  /** The reads to load again once it went through. It stays on screen until they have. */
  readonly refreshes: readonly ActionName[];
  /** After this it asks the person first. At most 30 days, which is also what it is without one. */
  readonly limitHours?: number;
}

/** When someone else depends on the answer, the types ask for a limit and honest waiting words. */
export type AboutAction<Name extends QueuedAction> = Name extends OthersDepend
  ? About & { readonly limitHours: number; readonly words: Required<Words> }
  : About;

export async function addThing<Name extends QueuedAction>(
  database: Database,
  action: Name,
  input: ActionInput<ContractOf<Name>>,
  { questId, words, refreshes, limitHours = Infinity }: AboutAction<Name>,
): Promise<number> {
  const limit = Math.min(limitHours * HOUR, LONGEST_WAIT);
  return database.write(async ({ read, run }) => {
    await run(
      `INSERT INTO outbox (request_id, action, input, happened_at, quest_id, words, refreshes,
        limit_ms, ask_at, stage, reason, errors) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', '', 0)`,
      randomUUID(),
      action,
      JSON.stringify(input),
      new Date().toISOString(),
      questId,
      JSON.stringify(words),
      JSON.stringify(refreshes),
      limit,
      Date.now() + limit,
    );
    const [row] = await read("SELECT max(id) AS id FROM outbox");
    return z.number().parse(row?.id);
  });
}

/** In the order they were made. */
export async function readThings(database: Pick<Store, "read">): Promise<Thing[]> {
  const rows = await database.read("SELECT * FROM outbox ORDER BY id");
  // A row this app can't read is never sent, and never stops the others. It still counts as unsent.
  return rows.flatMap((row) => rowSchema.safeParse(row).data ?? []);
}

/** How many never reached the server, as far as this phone knows. */
export async function countUnsent(database: Pick<Store, "read">): Promise<number> {
  const [row] = await database.read("SELECT count(*) AS unsent FROM outbox WHERE stage != 'done'");
  return z.number().parse(row?.unsent);
}

/** What each change may start from. */
const from = {
  /** The phone knows the server never did it. */
  notDone: "stage IN ('new', 'refused')",
  notAnswered: "stage IN ('new', 'sent')",
  sent: "stage = 'sent'",
  any: "true",
};

/** False, and nothing changed, when the thing is gone, got a new request id or moved on. */
function change(
  database: Database,
  { id, requestId }: Pick<Thing, "id" | "requestId">,
  stages: keyof typeof from,
  statement: string,
  ...values: (string | number)[]
): Promise<boolean> {
  return database.write(async ({ read, run }) => {
    const isHere = `id = ? AND request_id = ? AND ${from[stages]}`;
    const [row] = await read(`SELECT id FROM outbox WHERE ${isHere}`, id, requestId);
    if (!row) return false;
    await run(`${statement} WHERE id = ?`, ...values, id);
    return true;
  });
}

/** Call this before it leaves the phone. If the app dies on the way, it opens as sent. */
export const markSent = (database: Database, thing: Thing) =>
  change(database, thing, "notAnswered", "UPDATE outbox SET stage = 'sent'");

/** The server said that this try did nothing, so it is as it was before. */
export const putBack = (database: Database, thing: Thing) =>
  change(database, thing, "sent", "UPDATE outbox SET stage = ?", thing.stage);

export const countErrors = (database: Database, thing: Thing, errors: number) =>
  change(database, thing, "notAnswered", "UPDATE outbox SET errors = ?", errors);

/** Its photos were sent, so it names them as the server does. From here on it stays the same. */
export const nameFiles = (database: Database, thing: Thing, input: unknown) =>
  change(
    database,
    thing,
    "notAnswered",
    "UPDATE outbox SET errors = 0, input = ?",
    JSON.stringify(input),
  );

/**
 * The server doesn't have a photo that this one uses. The photos still on this phone go again, and
 * then this does, under a new request id. False when none are here, or when that was tried already.
 */
export function sendFilesAgain(database: Database, thing: Thing): Promise<boolean> {
  return database.write(async ({ read, run }) => {
    let input = JSON.stringify(thing.input);
    const sql = "SELECT id, file_id FROM files WHERE instr(?, file_id) > 0 AND id != file_id";
    const files = await read(sql, input);
    if (files.length === 0 || thing.sentFilesAgain) return false;
    for (const { id, file_id: fileId } of files) {
      input = input.replaceAll(String(fileId), String(id));
      // Not a copy of anything on the server any more, even if it was accepted once.
      await run("UPDATE files SET file_id = NULL, is_waiting = 1 WHERE id = ?", String(id));
    }
    await run(
      `UPDATE outbox SET stage = 'new', errors = 0, sent_files_again = 1, request_id = ?, input = ?
      WHERE id = ? AND request_id = ? AND ${from.sent}`,
      randomUUID(),
      input,
      thing.id,
      thing.requestId,
    );
    return true;
  });
}

export const markRefused = (database: Database, thing: Thing, reason: string) =>
  change(
    database,
    thing,
    "notAnswered",
    "UPDATE outbox SET stage = 'refused', errors = 0, reason = ?",
    reason,
  );

export const markDone = (database: Database, thing: Thing) =>
  change(database, thing, "sent", "UPDATE outbox SET stage = 'done'");

/** The server will never run the old request id, so the thing is new again. It still asks first. */
export const markTakenBack = (database: Database, thing: Thing) =>
  change(
    database,
    thing,
    "sent",
    "UPDATE outbox SET stage = 'new', errors = 0, request_id = ?",
    randomUUID(),
  );

const freshStart = `UPDATE outbox SET stage = 'new', errors = 0, reason = '', sent_files_again = 0,
  ask_at = ? + limit_ms, request_id = ?`;

/** The person changed it. It keeps its place in line. */
export const changeInput = (database: Database, thing: Thing, input: unknown) =>
  change(
    database,
    thing,
    "notDone",
    `${freshStart}, input = ?`,
    Date.now(),
    randomUUID(),
    JSON.stringify(input),
  );

/** The person wants it sent after all: it was refused, or it waited too long. */
export const startAgain = (database: Database, thing: Thing) =>
  change(database, thing, "notDone", freshStart, Date.now(), randomUUID());

export const deleteUnsent = (database: Database, thing: Thing) =>
  change(database, thing, "notDone", "DELETE FROM outbox");

/** Only once the server's answer is known. */
export const deleteAnswered = (database: Database, thing: Thing) =>
  change(database, thing, "any", "DELETE FROM outbox");
