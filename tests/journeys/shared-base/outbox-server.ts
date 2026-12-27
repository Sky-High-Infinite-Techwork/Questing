// The server for the outbox, photo and saved answer journeys. It answers with our real code on the journey's real
// database, but anyone can sign in, and only a few actions work. Until accounts is in, our own server
// lets no one in. It also passes the run's asks to app/journey/outbox-check.ts.
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { buffer } from "node:stream/consumers";

import { photoType } from "@questing/shared/actions/files";
import * as accounts from "@questing/shared/actions/accounts";
import * as live from "@questing/shared/actions/live";
import * as search from "@questing/shared/actions/search";

import { connectDatabase } from "../../../server/prisma/client.ts";
import { answerAction, type ActionSetup } from "../../../server/src/actions/answer.ts";
import { registerActions } from "../../../server/src/actions/handlers.ts";
import { repeatActions } from "../../../server/src/actions/repeat/take-back.ts";
import {
  checkArrived,
  fileActions,
  fileMissing,
  type FileSetup,
  takeFile,
} from "../../../server/src/files/files.ts";
import { answerFileLink, standInFiles } from "../../../server/src/services/files/stand-in.ts";
import { relayPort } from "../relay.ts";
import { people, quests } from "../seed/world.ts";

type Name = keyof typeof people;

interface Ran {
  readonly by: string;
  readonly questId: string;
}

export async function startOutboxServer(databaseUrl: string) {
  const db = connectDatabase(databaseUrl);
  const clock = () => new Date();
  const publicUrl = `http://localhost:${String(relayPort)}`;
  const files: FileSetup = { db, clock, store: standInFiles({ db, clock, publicUrl }) };
  /** The opening of the app that spoke last, and the one the run closed. */
  let launch = "";
  let closedLaunch = "";
  /** Everything new the app said, and which opening said it after how many asks. */
  const heard: string[] = [];
  /** Set for good once the app opens without the run opening it. */
  let startedAgain = "";
  /** Each stays until the app says it did it, because an answer can get lost on the way. */
  let asks: { readonly number: number }[] = [];
  let lastNumber = 0;
  const ask = (what: object) => {
    asks.push({ ...what, number: ++lastNumber });
    server.said = "";
  };
  /** Quests the server refuses to save. */
  const refused = new Set<string>();
  const server = {
    /** What the app last said about itself, like "lee/waiting,held". */
    said: "",
    heard,
    /** Every try that got here, with the phone's id for it. */
    tries: [] as (Ran & { readonly requestId: string })[],
    /** What was really done, in order. */
    ran: [] as Ran[],
    /**
     * "answers": like our server.
     * "silent": nothing gets through, except what the run and the app say to each other.
     * "loses answers": it does the work, and the phone never hears back.
     */
    mode: "answers" as "answers" | "silent" | "loses answers",
    refused,
    /** The next try of each action in here is done, and the phone never hears back. */
    losesNext: new Set<string>(),
    /** Stops the next photo on its way here, after its first piece. */
    cutsNextFile: false,
    /** Every time a photo started coming in. */
    fileTries: 0,
    signIn: (name: Name) => {
      ask({ signIn: { accountId: people[name].id, token: name } });
    },
    /** Signs them in and shows their account on a test screen, now and each time the app opens. */
    showAccount: (name: Name) => {
      ask({ show: { accountId: people[name].id, token: name } });
    },
    moveTo: async (name: Name, town: string) => {
      await db.profile.update({ where: { accountId: people[name].id }, data: { town } });
    },
    /** Call it after closing the app. Its last words can still be on their way, and don't count. */
    appClosed: () => {
      closedLaunch = launch;
      server.said = "";
    },
    save: (...saves: string[]) => {
      ask({ saves });
    },
    /** Sends one of the photos in photos/ as proof for the paid quest. */
    sendPhoto: (photo: string) => {
      ask({ photo: { name: photo, questId: quests.paid } });
    },
    /** After this the app also says how opening it went, like "sam/nothing/ready 5120". */
    openPhoto: (fileId: string) => {
      ask({ open: fileId });
    },
    /** What the store holds, and which files a proof uses, oldest first. */
    stored: async () => ({
      photos: (
        await db.standInFile.findMany({
          where: { content: { not: null } },
          orderBy: { createdAt: "asc" },
        })
      ).map(({ content }) => content ?? new Uint8Array()),
      usedIds: (
        await db.storedFile.findMany({
          where: { usedAt: { not: null } },
          orderBy: { createdAt: "asc" },
        })
      ).map(({ id }) => id),
    }),
    url: "",
    stop: async () => {
      http.close();
      http.closeAllConnections();
      await db.$disconnect();
    },
  };

  const setup: ActionSetup = {
    actions: {
      ...repeatActions(db),
      ...fileActions({
        ...files,
        openRules: [
          ({ questId }, accountId) =>
            Promise.resolve(questId === quests.paid && accountId === people.sam.id),
        ],
      }),
      ...registerActions(accounts, {
        loadMyAccount: {
          who: "signed_in",
          kind: "read",
          run: async (_input, { accountId }) => {
            const { firstName, town, findsWork, postsQuests } = await db.profile.findUniqueOrThrow({
              where: { accountId },
            });
            const isIdVerified = false;
            const data = { accountId, firstName, town, findsWork, postsQuests, isIdVerified };
            return { ok: true, data };
          },
        },
      }),
      ...registerActions(live, {
        addProof: {
          who: "signed_in",
          kind: "write",
          before: async ({ proof }, { accountId }) => {
            const isHere =
              "fileId" in proof &&
              (await checkArrived(files, { fileId: proof.fileId, ownerId: accountId }));
            return isHere ? null : fileMissing;
          },
          run: async ({ questId, proof }, { accountId }, { tx, arrivedAt }) => {
            const file = { id: "fileId" in proof ? proof.fileId : "", ownerId: accountId, questId };
            const contentTypes = photoType.options;
            if (!(await takeFile(tx, { ...file, contentTypes, now: arrivedAt })))
              return fileMissing;
            server.ran.push({ by: nameOf(accountId), questId: "a photo" });
            return { ok: true, data: { proofId: randomUUID() } };
          },
        },
      }),
      ...registerActions(search, {
        saveQuest: {
          who: "signed_in",
          kind: "write",
          run: ({ questId }, { accountId }) => {
            if (refused.has(questId)) {
              return Promise.resolve({ ok: false, code: "not_found", message: "It's gone." });
            }
            server.ran.push({ by: nameOf(accountId), questId });
            return Promise.resolve({ ok: true, data: { questId } });
          },
        },
      }),
    },
    // The token is the name. A made-up sign-in is enough, because sign-ins are not what this proves.
    findPerson: (token) =>
      Promise.resolve(
        token in people ? { accountId: people[token as Name].id, sessionId: token } : null,
      ),
    db,
    clock,
  };

  /** Null when the phone gets no answer. */
  async function answer(incoming: IncomingMessage): Promise<Response | null> {
    const [path = "", query] = (incoming.url ?? "").split("?");
    const [, kind = "", name = "", ...rest] = path.split("/");
    if (kind === "files" && incoming.method === "PUT") {
      server.fileTries += 1;
      if (server.cutsNextFile) {
        server.cutsNextFile = false;
        await once(incoming, "data");
        return null;
      }
    }
    const body = await buffer(incoming);
    if (kind === "journey" && name === "outbox") {
      const [from = "", done = "", ...said] = rest;
      if (from === closedLaunch) return null;
      const words = decodeURIComponent(said.join("/"));
      const notes = new URLSearchParams(query).get("notes");
      if (notes) console.log(notes.replace(/^/gm, "The app: "));
      if (from !== launch && launch !== closedLaunch) {
        startedAgain = "failed: the app started again by itself";
      }
      launch = from;
      const line = `${from}, ${done} done: ${words}`;
      if (line !== heard.at(-1)) heard.push(line);
      asks = asks.filter(({ number }) => number > Number(done));
      // Said before it did what was asked, so it doesn't count yet.
      if (!asks[0]) server.said = words;
      if (startedAgain) server.said = startedAgain;
      return Response.json(asks[0] ?? {});
    }
    if (kind === "journey" && name === "photo") {
      return new Response(await readFile(new URL(`photos/${rest.join()}`, import.meta.url)));
    }
    if (kind === "journey") return new Response(null, { status: 404 });
    if (server.mode === "silent") return null;
    if (kind === "build") return Response.json({ commit: "the outbox journey" });
    const headers = Object.entries(incoming.headers).map(([key, value]) => [key, String(value)]);
    const request = new Request(new URL(incoming.url ?? "", "http://phone.test"), {
      method: incoming.method ?? "GET",
      body: incoming.method === "GET" ? null : body,
      headers: Object.fromEntries(headers) as Record<string, string>,
    });
    if (kind === "files") return answerFileLink(request, decodeURIComponent(name), { db, clock });
    if (name === "saveQuest") {
      server.tries.push({
        by: request.headers.get("authorization")?.replace("Bearer ", "") ?? "",
        requestId: request.headers.get("x-questing-request") ?? "",
        questId: (JSON.parse(body.toString()) as { questId: string }).questId,
      });
    }
    const real = await answerAction(request, name, setup);
    return server.mode === "loses answers" || server.losesNext.delete(name) ? null : real;
  }

  const http = createServer((incoming, reply) => {
    void answer(incoming).then(
      async (response) => {
        if (!response) {
          incoming.socket.destroy();
          return;
        }
        reply.writeHead(response.status, Object.fromEntries(response.headers));
        reply.end(Buffer.from(await response.arrayBuffer()));
      },
      (error: unknown) => {
        console.error(error);
        incoming.socket.destroy();
      },
    );
  }).listen(0, "127.0.0.1");
  await once(http, "listening");
  server.url = `http://127.0.0.1:${String((http.address() as AddressInfo).port)}`;
  return server;
}

function nameOf(accountId: string): string {
  return Object.entries(people).find(([, { id }]) => id === accountId)?.[0] ?? accountId;
}
