// Asks the test site which commit it runs, and waits for it when it has to wake up first.
import { actionHeaders } from "@questing/shared/action";

export type ServerState =
  | { readonly is: "checking" | "waking" | "no_signal" | "no_answer" }
  | { readonly is: "answered"; readonly commit: string };

interface Setup {
  /** Like https://api.example.com, with no slash at the end. */
  readonly serverUrl: string;
  readonly appCommit: string;
  readonly onChange: (state: ServerState) => void;
}

export interface ServerCheck {
  /** Starts from the beginning, also when a check is already going. */
  readonly start: () => void;
  readonly stop: () => void;
}

const seconds = 1000;
/** A free test site falls asleep, and takes about a minute to wake. */
const giveUpAfter = 120 * seconds;
/** A phone with no signal fails faster than this. A server that is awake answers faster than this. */
const slowAfter = 5 * seconds;
const longestTry = 20 * seconds;
const restBetweenTries = 2 * seconds;
const restWithoutSignal = 15 * seconds;

export function createServerCheck({ serverUrl, appCommit, onChange }: Setup): ServerCheck {
  // Only the newest check may say anything. An older one that is still waiting goes quiet.
  let newest: symbol | null = null;

  const start = () => {
    const mine = Symbol("check");
    newest = mine;
    const isNewest = () => newest === mine;
    const say = (state: ServerState) => {
      if (isNewest()) onChange(state);
    };
    void checkUntilAnswered(isNewest, say).then((state) => {
      if (!isNewest()) return;
      onChange(state);
      if (state.is === "no_signal") {
        setTimeout(() => {
          if (isNewest()) start();
        }, restWithoutSignal);
      }
    });
  };

  async function checkUntilAnswered(
    isNewest: () => boolean,
    say: (state: ServerState) => void,
  ): Promise<ServerState> {
    const startedAt = Date.now();
    const isSlow = setTimeout(() => {
      say({ is: "waking" });
    }, slowAfter);
    try {
      while (isNewest() && Date.now() - startedAt < giveUpAfter) {
        const left = giveUpAfter - (Date.now() - startedAt);
        const answer = await askOnce(serverUrl, appCommit, Math.min(longestTry, left));
        if (answer !== "not_ready") return answer;
        await rest(restBetweenTries);
      }
      return { is: "no_answer" };
    } finally {
      clearTimeout(isSlow);
    }
  }

  return {
    start,
    stop: () => {
      newest = null;
    },
  };
}

async function askOnce(
  serverUrl: string,
  appCommit: string,
  waitMs: number,
): Promise<ServerState | "not_ready"> {
  const askedAt = Date.now();
  const timer = new AbortController();
  const timeout = setTimeout(() => {
    timer.abort();
  }, waitMs);
  try {
    const reply = await fetch(`${serverUrl}/build`, {
      headers: { [actionHeaders.appCommit]: appCommit },
      signal: timer.signal,
    });
    const commit = readCommit(await reply.text());
    return commit === null ? "not_ready" : { is: "answered", commit };
  } catch {
    return Date.now() - askedAt < Math.min(slowAfter, waitMs) ? { is: "no_signal" } : "not_ready";
  } finally {
    clearTimeout(timeout);
  }
}

/** Null for anything our server doesn't say, like the host's own "starting" page. */
function readCommit(body: string): string | null {
  try {
    const answer: unknown = JSON.parse(body);
    if (typeof answer !== "object" || answer === null || !("commit" in answer)) return null;
    const { commit } = answer;
    return typeof commit === "string" && /^([0-9a-f]{40}|unknown)$/.test(commit) ? commit : null;
  } catch {
    return null;
  }
}

function rest(ms: number): Promise<void> {
  return new Promise((done) => {
    setTimeout(done, ms);
  });
}
