// Sits between the phone and the server, so a run can cut the signal, bring it back, lose a reply,
// and see what the app really sent.
import { once } from "node:events";
import { createServer, request, type RequestListener, type Server } from "node:http";

/** Built into the app before anything starts, so it can't be a free port. */
export const relayPort = 4310;

/**
 * Ask this of the relay to turn off `loseReplies` from inside a file of taps. A new Maestro can take
 * minutes to start on the iPhone, and a sign-in code can be sent again for only two.
 */
export const stopLosingPath = "/relay/stop-losing-replies";

/** Where the app's own storage check says what it found. See app/journey/store-check.ts. */
export const storeReportPath = "/journey/store/";

/** What one request was. No bodies and no sign-in tokens are kept. */
interface Seen {
  readonly method: string;
  readonly path: string;
  readonly appCommit: string | undefined;
  readonly cameAt: string;
  /** How it ended. A slow server and an app that stopped waiting look the same on the screen. */
  ended: string;
}

/** A whole, good answer to the app's question about which commit the server is. */
interface BuildAnswer {
  readonly appCommit: string | undefined;
  readonly serverCommit: string | undefined;
}

export interface Relay {
  /** What the app tried to send. The server may never have answered. */
  readonly seen: readonly Seen[];
  /** What the server really answered to GET /build, with the answer passed on in full. */
  readonly buildAnswers: readonly BuildAnswer[];
  /** Lets the phone reach the server. */
  readonly open: () => Promise<void>;
  /** Refuses every connection, like no signal. */
  readonly close: () => Promise<void>;
  /**
   * Like a signal too weak to use. It takes the app's storage report and never answers, and drops
   * everything else. `close` lets go of the report. `open` doesn't, so the app has to do without it.
   */
  readonly hangStoreReport: () => Promise<void>;
  /** The server does the work, but the phone never hears back. */
  readonly loseNextReply: () => void;
  /** Puts another server behind it, for a journey whose actions ours doesn't have yet. */
  readonly passTo: (serverUrl: string) => void;
  /** Has the app show the test screen where Home would be, from now on. See app/journey/outbox-check.ts. */
  readonly askForStandIn: () => void;
  /**
   * Loses every reply until it is turned off. On a phone this is the sure one, because the phone may
   * ask again by itself, and the app asks for the server's commit at any time.
   *
   * Name one action's path to lose only its replies. A send from the outbox needs that: the outbox asks
   * the server for its commit first, and sends nothing when that answer is lost too.
   */
  readonly loseReplies: (which: boolean | `/actions/${string}`) => void;
}

function commitIn(text: string): string | undefined {
  try {
    const { commit } = JSON.parse(text) as { commit?: unknown };
    return typeof commit === "string" ? commit : undefined;
  } catch {
    return undefined;
  }
}

export function createRelay(firstServer: string, port = relayPort): Relay {
  let serverUrl = firstServer;
  const seen: Seen[] = [];
  const buildAnswers: BuildAnswer[] = [];
  let losesNextReply = false;
  let losesReplies: boolean | string = false;
  let asksForStandIn = false;
  let hangsStoreReport = false;
  let servers: Server[] = [];

  const pass: RequestListener = (incoming, reply) => {
    const { method = "", url = "/" } = incoming;
    // The server must not squeeze its answers, so the relay can read them.
    const headers = { ...incoming.headers, "accept-encoding": "identity" };
    const path = url.split("?")[0] ?? url;
    if (path === stopLosingPath) {
      losesReplies = false;
      reply.writeHead(204).end();
      return;
    }
    // Not one of the app's own questions, and it comes twice a second.
    if (asksForStandIn && !hangsStoreReport && path.startsWith("/journey/outbox/")) {
      reply.setHeader("content-type", "application/json").end('{"standIn":true}');
      return;
    }
    const header = incoming.headers["x-questing-app-commit"];
    const appCommit = typeof header === "string" ? header : undefined;
    const came = Date.now();
    const asked: Seen = {
      ...{ method, path, appCommit },
      ...{ cameAt: new Date(came).toISOString(), ended: "no answer yet" },
    };
    seen.push(asked);
    reply.on("close", () => {
      const how = reply.writableFinished
        ? `answered ${String(reply.statusCode)}`
        : "cut off with no whole answer";
      asked.ended = `${how} after ${String(Date.now() - came)} ms`;
    });
    if (hangsStoreReport) {
      if (!path.startsWith(storeReportPath)) incoming.socket.destroy();
      return;
    }
    const losesReply = losesNextReply || losesReplies === true || losesReplies === path;
    losesNextReply = false;

    const outgoing = request(new URL(url, serverUrl), { method, headers }, (answer) => {
      answer.on("error", () => incoming.socket.destroy());
      if (losesReply) {
        // Waits for the whole answer, so the server has surely finished.
        answer.resume().on("end", () => incoming.socket.destroy());
        return;
      }
      reply.writeHead(answer.statusCode ?? 502, answer.headers);
      if (method === "GET" && path === "/build" && answer.statusCode === 200) {
        let text = "";
        answer.on("data", (piece: Buffer) => (text += piece.toString()));
        reply.on("finish", () => buildAnswers.push({ appCommit, serverCommit: commitIn(text) }));
      }
      answer.pipe(reply);
    });
    outgoing.on("error", () => incoming.socket.destroy());
    incoming.pipe(outgoing);
  };

  const close = async () => {
    const closing = servers;
    servers = [];
    await Promise.all(
      closing.map(async (server) => {
        server.close();
        server.closeAllConnections();
        await once(server, "close");
      }),
    );
  };

  const listen = async () => {
    if (servers.length > 0) return;
    // "localhost" on a phone can mean either address.
    for (const host of ["127.0.0.1", "::1"]) {
      const server = createServer(pass).listen(port, host);
      try {
        await once(server, "listening");
        servers.push(server);
      } catch (error) {
        // A machine without the newer kind of address can't be asked on it either.
        if ((error as NodeJS.ErrnoException).code === "EAFNOSUPPORT") continue;
        await close();
        throw new Error(`The relay can't use port ${String(port)} on ${host}.`, { cause: error });
      }
    }
  };

  return {
    seen,
    buildAnswers,
    close,
    loseNextReply: () => (losesNextReply = true),
    passTo: (url) => (serverUrl = url),
    askForStandIn: () => (asksForStandIn = true),
    loseReplies: (which) => (losesReplies = which),
    hangStoreReport: async () => {
      hangsStoreReport = true;
      await listen();
    },
    open: async () => {
      hangsStoreReport = false;
      await listen();
    },
  };
}
