// The test site's stand-in for the private file store. It keeps files in our own database, because
// the test site's host loses its disk. The live site never uses it.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import type { PrismaClient } from "../../../prisma/generated/client.ts";
import type { JobKind } from "../../jobs/run-jobs.ts";
import { isShut, photoAnswer } from "../../files/files.ts";
import type { FileOpener, Services } from "../slots.ts";

const longestFile = 25 * 1024 * 1024;
const hour = 60 * 60_000;
const keepForMs = 7 * 24 * hour;

/** What a link is for: sending the file, or opening it as one of these. */
type Use = "PUT" | FileOpener;

interface StandIn {
  readonly db: PrismaClient;
  readonly clock: () => Date;
}

/** `publicUrl` is where phones reach this server. */
export function standInFiles({
  db,
  publicUrl,
  clock,
}: StandIn & { readonly publicUrl: string }): Services["files"] {
  function link(use: Use, key: string, linkSecret: Uint8Array, endsAt: Date): string {
    const url = new URL(`/files/${encodeURIComponent(key)}`, publicUrl);
    const ends = String(endsAt.getTime());
    url.searchParams.set("ends", ends);
    if (use !== "PUT") url.searchParams.set("for", use);
    url.searchParams.set("proof", sign(linkSecret, use, ends));
    return url.href;
  }

  return {
    linkToSend: async (key, contentType, endsAt) => {
      const linkSecret = randomBytes(32);
      await db.standInFile.create({ data: { key, linkSecret, contentType, createdAt: clock() } });
      return {
        url: link("PUT", key, linkSecret, endsAt),
        headers: { "Content-Type": contentType, "If-None-Match": "*" },
      };
    },
    linkToOpen: async (key, endsAt, madeFor) => {
      const { linkSecret } = await db.standInFile.findUniqueOrThrow({
        where: { key },
        select: { linkSecret: true },
      });
      return link(madeFor, key, linkSecret, endsAt);
    },
    read: async (key) => {
      const file = await db.standInFile.findUnique({ where: { key }, select: { content: true } });
      return file?.content ?? null;
    },
    delete: async (key) => {
      await db.standInFile.deleteMany({ where: { key } });
    },
  };
}

/** Takes a file, or gives it back, for someone who has a link that hasn't ended. */
export async function answerFileLink(
  request: Request,
  key: string,
  { db, clock }: StandIn,
): Promise<Response> {
  const file = await db.standInFile.findUnique({ where: { key }, omit: { content: true } });
  const { searchParams } = new URL(request.url);
  const ends = searchParams.get("ends") ?? "";
  const proof = searchParams.get("proof") ?? "";
  const opener = searchParams.get("for") === "owner" ? "owner" : "other";
  const use = request.method === "PUT" ? "PUT" : opener;
  if (!file || !isSame(proof, sign(file.linkSecret, use, ends))) return status(403);
  if (Number(ends) <= clock().getTime()) return status(403);
  return use === "PUT" ? take(request, file, db) : giveBack(file, use, db);
}

async function take(
  request: Request,
  { key, contentType }: { key: string; contentType: string },
  db: PrismaClient,
): Promise<Response> {
  const { headers } = request;
  if (headers.get("content-type") !== contentType || headers.get("if-none-match") !== "*") {
    return status(403);
  }
  const content = await readFile(request);
  if (content === "too long") return status(413);
  if (content === "cut off") return status(400);
  const { count } = await db.standInFile.updateMany({
    where: { key, content: null },
    data: { content },
  });
  return status(count === 1 ? 200 : 412);
}

/** A file is only taken whole, so a lost signal never leaves half of one. */
async function readFile(
  request: Request,
): Promise<Uint8Array<ArrayBuffer> | "too long" | "cut off"> {
  const pieces: Uint8Array[] = [];
  let length = 0;
  try {
    for await (const piece of request.body ?? []) {
      length += piece.byteLength;
      if (length > longestFile) return "too long";
      pieces.push(piece);
    }
  } catch {
    return "cut off";
  }
  const promised = request.headers.get("content-length");
  if (length === 0 || (promised !== null && Number(promised) !== length)) return "cut off";
  const content = new Uint8Array(length);
  let at = 0;
  for (const piece of pieces) {
    content.set(piece, at);
    at += piece.byteLength;
  }
  return content;
}

async function giveBack(
  { key, contentType }: { key: string; contentType: string },
  opener: FileOpener,
  db: PrismaClient,
): Promise<Response> {
  const file = await db.standInFile.findUnique({ where: { key }, select: { content: true } });
  if (!file?.content) return status(404);
  // Asked last, so a hold set while the file was being read counts too. A photo with a hold can't lose
  // its row, so a file without one has nothing that shuts it.
  const saved = await db.contentCheck.findFirst({
    where: { file: { storageKey: key } },
    select: photoAnswer,
  });
  if (isShut(saved, opener)) return status(403);
  return new Response(file.content, {
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/** The test site is small, so nothing stays in it for long. */
export function standInJobs({ db, clock }: StandIn) {
  return {
    empty_stand_in_files: {
      every: hour,
      run: async () => {
        const before = new Date(clock().getTime() - keepForMs);
        await db.standInFile.deleteMany({ where: { createdAt: { lt: before } } });
      },
    },
  } satisfies Record<string, JobKind>;
}

/** Only this server knows a file's secret, so nobody else can make a link or change when it ends. */
function sign(linkSecret: Uint8Array, use: Use, ends: string): string {
  return createHmac("sha256", linkSecret).update(`${use} ${ends}`).digest("base64url");
}

function isSame(sent: string, right: string): boolean {
  const [a, b] = [Buffer.from(sent), Buffer.from(right)];
  return a.length === b.length && timingSafeEqual(a, b);
}

function status(code: number): Response {
  return new Response(null, { status: code, headers: { "Cache-Control": "no-store" } });
}
