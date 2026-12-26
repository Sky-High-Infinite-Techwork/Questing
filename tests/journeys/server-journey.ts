// One server journey: real actions sent to the real server, with a fresh world each time.
import { test } from "node:test";

import type { Action, ActionResult } from "@questing/shared/action";

import { startWorld, type World } from "./world.ts";

interface Tools extends World {
  /** Sends one action the way the app does, signed in when given a session token. */
  readonly send: (name: string, input: unknown, token?: string) => Promise<ActionResult<Action>>;
}

export async function serverJourney(
  name: string,
  steps: (tools: Tools) => Promise<void>,
): Promise<void> {
  await test(name, async () => {
    const world = await startWorld();
    const send: Tools["send"] = async (action, input, token) => {
      const answer = await fetch(`${world.serverUrl}/actions/${action}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token && { Authorization: `Bearer ${token}` }),
        },
        body: JSON.stringify(input),
      });
      return (await answer.json()) as ActionResult<Action>;
    };
    try {
      await steps({ ...world, send });
    } catch (error) {
      console.error(`What the server printed:\n${world.serverLog()}`);
      throw error;
    } finally {
      world.stop();
    }
  });
}
