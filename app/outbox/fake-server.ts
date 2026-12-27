// Stands in for our server in tests. Like the real one it runs each request id once, gives a repeat
// the same answer, and refuses a changed input under a used id. A test can cut the signal, lose an
// answer, hold one back or make it say something else.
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

export function createFakeServer() {
  const answers = new Map<string, { input: string; answer: Answer }>();
  const next: Answer[] = [];
  let held: (() => void)[] = [];

  const server = {
    address,
    /** Every action that got here, repeats too. */
    asked: [] as Asked[],
    /** What really happened, in order. */
    ran: [] as Asked[],
    hasSignal: true,
    /** Actions still get here, but no answer gets back. */
    losesAnswers: false,
    /** Actions wait here until `letGo`. */
    holds: false,
    checks: 0,
    /** The next actions get these answers instead, and nothing runs. */
    says: (...answer: Answer[]) => void next.push(...answer),
    letGo: () => {
      server.holds = false;
      held.forEach((go) => {
        go();
      });
      held = [];
    },
    fetch: async (url: string, options: { headers?: Record<string, string>; body?: string }) => {
      if (!server.hasSignal) throw new TypeError("Network request failed");
      if (url === `${address}/build`) {
        server.checks += 1;
        return Response.json({ commit: "abc" });
      }
      const headers = options.headers ?? {};
      const asked: Asked = {
        name: url.replace(`${address}/actions/`, ""),
        input: JSON.parse(options.body ?? "") as Asked["input"],
        requestId: headers["x-questing-request"] ?? "",
        token: headers.Authorization ?? "",
      };
      server.asked.push(asked);
      if (server.holds) await new Promise<void>((resolve) => held.push(resolve));
      const answer = next.shift() ?? run(asked);
      if (server.losesAnswers) throw new TypeError("Network request failed");
      return Response.json(answer);
    },
  };

  function run(asked: Asked): Answer {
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
      arrivesAt: new Date().toISOString(),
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
