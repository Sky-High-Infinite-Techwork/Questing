// One server journey: real actions sent to the real server, with a fresh world each time.
import { test } from "node:test";

import { type Action, actionHeaders, type ActionResult } from "@questing/shared/action";
import { appVersion } from "@questing/shared/app-version";

import { commitUnderTest, startWorld, type World } from "./world.ts";

/** One tap. Sending the same one again is a repeat, so the server does it once. */
interface Tap {
  /** A random UUID. */
  readonly requestId: string;
  /** In UTC, like 2027-01-04T19:00:00Z. */
  readonly happenedAt: string;
}

interface SendOptions {
  /** The session token of whoever sends it. Left out, no one is signed in. */
  readonly token?: string;
  /** An action that changes something needs one. The server refuses it as "bad_input" without. */
  readonly tap?: Tap;
}

/** Sends one action the way the app does. */
type Send = (name: string, input: unknown, options?: SendOptions) => Promise<ActionResult<Action>>;

interface Tools extends World {
  readonly send: Send;
}

export function createSend(serverUrl: string, commit = commitUnderTest()): Send {
  return async (name, input, { token, tap } = {}) => {
    const answer = await fetch(`${serverUrl}/actions/${name}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        [actionHeaders.appVersion]: String(appVersion),
        [actionHeaders.appCommit]: commit,
        [actionHeaders.happenedAt]: tap?.happenedAt ?? new Date().toISOString(),
        ...(tap && { [actionHeaders.requestId]: tap.requestId }),
        ...(token !== undefined && { Authorization: `Bearer ${token}` }),
      },
      body: JSON.stringify(input),
    });
    return (await answer.json()) as ActionResult<Action>;
  };
}

export async function serverJourney(
  name: string,
  steps: (tools: Tools) => Promise<void>,
  settings?: Record<string, string>,
): Promise<void> {
  await test(name, async () => {
    const world = await startWorld(commitUnderTest(), settings);
    try {
      await steps({ ...world, send: createSend(world.serverUrl) });
    } catch (error) {
      console.error(`What the server printed:\n${world.serverLog()}`);
      throw error;
    } finally {
      world.stop();
    }
  });
}
