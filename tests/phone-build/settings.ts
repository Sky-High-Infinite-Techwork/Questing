// What a phone build must be told before it starts, and what its finished files must then hold.
import { appId } from "../journeys/phones.ts";

export interface Expected {
  readonly id: string;
  readonly commit: string;
  readonly buildNumber: number;
  /** Missing until the test site is live. */
  readonly serverUrl: string | undefined;
}

/** The app config fills in a missing site or commit for a local run. A build for real phones never may. */
export function readSettings(env: Record<string, string | undefined>): Expected {
  if (env.QUESTING_APP !== "test") {
    throw new Error(`QUESTING_APP must be "test", not "${env.QUESTING_APP ?? ""}".`);
  }
  const commit = env.QUESTING_COMMIT ?? "";
  if (!/^[0-9a-f]{40}$/.test(commit)) {
    throw new Error(`QUESTING_COMMIT must be a full commit id, not "${commit}".`);
  }
  // A real phone can't reach this machine, so unlike the simulated phones it never gets plain http.
  const serverUrl = env.QUESTING_SERVER_URL || undefined;
  if (serverUrl && !serverUrl.startsWith("https://")) {
    throw new Error(`QUESTING_SERVER_URL must start with https://, not "${serverUrl}".`);
  }
  const run = Number(env.GITHUB_RUN_NUMBER);
  const attempt = Number(env.GITHUB_RUN_ATTEMPT);
  if (!(run > 0 && attempt >= 0))
    throw new Error("GitHub gave no run number, so there is no build number.");
  return { id: appId, commit, buildNumber: run * 100 + attempt, serverUrl };
}

/** The words the app config leaves inside both apps. */
export interface ConfigInApp {
  readonly extra?: {
    readonly site?: string;
    readonly commit?: string;
    readonly serverUrl?: string;
  };
}

/** One line for each thing that is not as expected. */
export function differences(
  pairs: Record<string, readonly [found: unknown, expected: unknown]>,
): string[] {
  return Object.entries(pairs)
    .filter(([, [found, expected]]) => found !== expected)
    .map(([what, [found, expected]]) => `${what} is ${String(found)}, not ${String(expected)}`);
}

export function configProblems({ extra }: ConfigInApp, expected: Expected): string[] {
  return differences({
    "The site": [extra?.site, "test"],
    "The commit": [extra?.commit, expected.commit],
    "The server address": [extra?.serverUrl, expected.serverUrl],
  });
}
