// Stands in for our server in tests. Like the real one it runs each request id once, gives a repeat
// the same answer, and refuses a changed input under a used id. A test can cut the signal, lose an
// answer, hold one back or make it say something else. It has a store for photos too, which takes
// each one once.
interface Answer {
  ok: boolean;
  code?: string;
  message?: string;
  data?: unknown;
}

interface Asked {
  name: string;
  input: Record<string, unknown>;
  requestId: string;
  token: string;
}

const address = "https://questing.test";
const storeAddress = "https://store.test";

export function createFakeServer() {
  const answers = new Map<string, { input: string; answer: Answer }>();
  const next: Answer[] = [];
  let held: (() => void)[] = [];
  let rooms = 0;

  const server = {
    address,
    /** Every action that got here, repeats too. */
    asked: [] as Asked[],
    /** What really happened, in order. */
    ran: [] as Asked[],
    hasSignal: true,
    /** Actions still get here, but no answer gets back. */
    losesAnswers: false,
    /** The photos in the store, by fileId. */
    files: new Map<string, Uint8Array>(),
    /** Every photo that was sent there, by fileId, repeats too. */
    filesSent: [] as string[],
    /** The next photos get these answers from the store instead. A 0 is none, and the photo is lost. */
    storeSays: [] as number[],
    /** Photos stop on the way, until the phone gives up on them. */
    filesStandStill: false,
    /** Actions wait here until `letGo`. */
    holds: false,
    checks: 0,
    /** An action with this name, or this in its input, always gets this answer. Nothing runs. */
    stops: new Map<string, string>(),
    /** The next actions get these answers instead, and nothing runs. */
    says: (...answer: Answer[]) => void next.push(...answer),
    letGo: () => {
      server.holds = false;
      held.forEach((go) => {
        go();
      });
      held = [];
    },
    fetch: async (url: string, options: RequestInit & { headers?: Record<string, string> }) => {
      if (!server.hasSignal) throw new TypeError("Network request failed");
      if (url.startsWith(storeAddress)) return visitStore(url, options);
      if (url === `${address}/build`) {
        server.checks += 1;
        return Response.json({ commit: "abc" });
      }
      const headers = options.headers ?? {};
      const asked: Asked = {
        name: url.replace(`${address}/actions/`, ""),
        input: JSON.parse(options.body as string) as Asked["input"],
        requestId: headers["x-questing-request"] ?? "",
        token: headers.Authorization ?? "",
      };
      server.asked.push(asked);
      if (server.holds) await new Promise<void>((resolve) => held.push(resolve));
      const stopped = [asked.name, ...Object.values(asked.input)].find((one) =>
        server.stops.has(String(one)),
      );
      const code = server.stops.get(String(stopped));
      const answer = next.shift() ?? (code ? refusal(code) : run(asked));
      if (server.losesAnswers) throw new TypeError("Network request failed");
      return Response.json(answer);
    },
  };

  async function visitStore(url: string, { method, body, signal }: RequestInit) {
    const fileId = url.replace(`${storeAddress}/`, "");
    if (method !== "PUT") {
      const file = server.files.get(fileId);
      return file ? new Response(new Uint8Array(file)) : new Response(null, { status: 404 });
    }
    server.filesSent.push(fileId);
    if (server.filesStandStill) {
      await new Promise((_, reject) =>
        signal?.addEventListener("abort", () => {
          reject(new Error("Aborted"));
        }),
      );
    }
    const status = server.storeSays.shift() ?? (server.files.has(fileId) ? 412 : 200);
    if (status === 200) server.files.set(fileId, body as Uint8Array);
    if (status === 0 || server.losesAnswers) throw new TypeError("Network request failed");
    return new Response(null, { status });
  }

  function link(fileId: string) {
    const expiresAt = new Date(Date.now() + 900_000).toISOString();
    const url = `${storeAddress}/${fileId}`;
    return { fileId, expiresAt, uploadUrl: url, openUrl: url, contentType: "image/jpeg" };
  }

  function run(asked: Asked): Answer {
    if (asked.name === "startUpload") {
      rooms += 1;
      const fileId = `f0000000-0000-4000-8000-${String(rooms).padStart(12, "0")}`;
      return { ok: true, data: { ...link(fileId), uploadHeaders: { "if-none-match": "*" } } };
    }
    if (asked.name === "openFile") {
      const fileId = String(asked.input.fileId);
      return server.files.has(fileId) ? { ok: true, data: link(fileId) } : refusal("not_found");
    }
    if (asked.name === "takeBack") {
      const id = String(asked.input.requestId);
      const before = answers.get(id);
      if (!before) answers.set(id, { input: "", answer: refusal("taken_back") });
      const wasTakenBack = !before || before.answer.code === "taken_back";
      const known = before?.answer.ok ? "already_done" : "already_refused";
      return { ok: true, data: { outcome: wasTakenBack ? "taken_back" : known } };
    }
    const input = JSON.stringify(asked.input);
    const before = answers.get(asked.requestId);
    if (before && before.answer.code !== "taken_back" && before.input !== input) {
      return refusal("bad_input");
    }
    if (before) return before.answer;
    server.ran.push(asked);
    const data = {
      offerId: asked.input.questId,
      proofId: asked.input.questId,
      reportId: asked.requestId,
      disputeId: null,
      evidenceId: asked.requestId,
      materialsId: asked.requestId,
      accountId: asked.requestId,
      questId: asked.requestId,
      status: asked.name === "confirmAndPay" ? "paid" : "done",
      arrivesAt: new Date().toISOString(),
      sentAt: new Date().toISOString(),
      ...asked.input,
    };
    const answer = { ok: true, data };
    answers.set(asked.requestId, { input, answer });
    return answer;
  }

  return server;
}

export type FakeServer = ReturnType<typeof createFakeServer>;

export function refusal(code: string, message = "The server said no."): Answer {
  return { ok: false, code, message };
}
