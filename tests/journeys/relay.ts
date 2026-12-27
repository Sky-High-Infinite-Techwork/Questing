// Sits between the phone and the server, so a run can cut the signal, bring it back, lose a reply,
// and see what the app really sent.
import { once } from "node:events";
import { createServer, request, type RequestListener, type Server } from "node:http";

/** Built into the app before anything starts, so it can't be a free port. */
export const relayPort = 4310;

/** What one request was. No bodies and no sign-in tokens are kept. */
interface Seen {
  readonly method: string;
  readonly path: string;
  readonly appCommit: string | undefined;
}

export interface Relay {
  readonly seen: readonly Seen[];
  /** Lets the phone reach the server. */
  readonly open: () => Promise<void>;
  /** Refuses every connection, like no signal. */
  readonly close: () => Promise<void>;
  /** The server does the work, but the phone never hears back. */
  readonly loseNextReply: () => void;
}

export function createRelay(serverUrl: string, port = relayPort): Relay {
  const seen: Seen[] = [];
  let losesNextReply = false;
  let servers: Server[] = [];

  const pass: RequestListener = (incoming, reply) => {
    const { method = "", url = "/", headers } = incoming;
    const appCommit = headers["x-questing-app-commit"];
    seen.push({
      method,
      path: url.split("?")[0] ?? url,
      appCommit: typeof appCommit === "string" ? appCommit : undefined,
    });
    const losesReply = losesNextReply;
    losesNextReply = false;

    const outgoing = request(new URL(url, serverUrl), { method, headers }, (answer) => {
      if (losesReply) {
        // Waits for the whole answer, so the server has surely finished.
        answer.resume().on("end", () => incoming.socket.destroy());
        return;
      }
      reply.writeHead(answer.statusCode ?? 502, answer.headers);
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

  return {
    seen,
    close,
    loseNextReply: () => (losesNextReply = true),
    open: async () => {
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
    },
  };
}
