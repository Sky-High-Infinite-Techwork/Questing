// The server for the outbox journey. It answers with our real code on the journey's real database,
// but anyone can sign in, and one action works. Until accounts is in, our own server lets no one in.
// It also passes the run's asks to app/journey/outbox-check.ts.
import { once } from "node:events";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { text } from "node:stream/consumers";

import * as search from "@questing/shared/actions/search";

import { connectDatabase } from "../../../server/prisma/client.ts";
import { answerAction, type ActionSetup } from "../../../server/src/actions/answer.ts";
import { registerActions } from "../../../server/src/actions/handlers.ts";
import { repeatActions } from "../../../server/src/actions/repeat/take-back.ts";
import { people } from "../seed/world.ts";

type Name = keyof typeof people;

interface Ran {
  readonly by: string;
  readonly questId: string;
}

export async function startOutboxServer(databaseUrl: string) {
  const db = connectDatabase(databaseUrl);
  /** The opening of the app that spoke last, and the one the run closed. */
  let launch = "";
  let closedLaunch = "";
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
    signIn: (name: Name) => {
      ask({ signIn: { accountId: people[name].id, token: name } });
    },
    /** Call it after closing the app. Its last words can still be on their way, and don't count. */
    appClosed: () => {
      closedLaunch = launch;
      server.said = "";
    },
    save: (...saves: string[]) => {
      ask({ saves });
    },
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
    clock: () => new Date(),
  };

  /** Null when the phone gets no answer. */
  async function answer(incoming: IncomingMessage): Promise<Response | null> {
    const [, kind = "", name = "", ...rest] = (incoming.url ?? "").split("/");
    const body = await text(incoming);
    if (kind === "journey" && name === "outbox") {
      const [from = "", done = "", ...said] = rest;
      if (from === closedLaunch) return null;
      launch = from;
      asks = asks.filter(({ number }) => number > Number(done));
      // Said before it did what was asked, so it doesn't count yet.
      if (!asks[0]) server.said = decodeURIComponent(said.join("/"));
      return Response.json(asks[0] ?? {});
    }
    if (kind === "journey") return new Response(null, { status: 404 });
    if (server.mode === "silent") return null;
    if (kind === "build") return Response.json({ commit: "the outbox journey" });
    const headers = Object.entries(incoming.headers).map(([key, value]) => [key, String(value)]);
    const request = new Request("http://phone.test", {
      method: "POST",
      body,
      headers: Object.fromEntries(headers) as Record<string, string>,
    });
    if (name === "saveQuest") {
      server.tries.push({
        by: request.headers.get("authorization")?.replace("Bearer ", "") ?? "",
        requestId: request.headers.get("x-questing-request") ?? "",
        questId: (JSON.parse(body) as { questId: string }).questId,
      });
    }
    const real = await answerAction(request, name, setup);
    return server.mode === "loses answers" ? null : real;
  }

  const http = createServer((incoming, reply) => {
    void answer(incoming).then(
      async (response) => {
        if (!response) {
          incoming.socket.destroy();
          return;
        }
        reply.writeHead(response.status, { "content-type": "application/json" });
        reply.end(await response.text());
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
