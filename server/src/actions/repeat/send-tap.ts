// For tests: sends one tap through the real entry point, the way the app does.
import { type ActionSetup, answerAction } from "../answer.ts";

interface Tap {
  readonly name: string;
  readonly input: object;
  /** Null sends the tap without its id or its time. */
  readonly id: string | null;
  readonly at: string | null;
  /** The sign-in it is sent with. */
  readonly as: string;
}

export async function sendTap(setup: ActionSetup, { name, input, id, at, as }: Tap) {
  const headers = new Headers({
    "content-type": "application/json",
    authorization: `Bearer ${as}`,
  });
  if (id !== null) headers.set("x-questing-request", id);
  if (at !== null) headers.set("x-questing-happened-at", at);
  const body = JSON.stringify(input);
  const request = new Request("https://questing.test", { method: "POST", body, headers });
  const response = await answerAction(request, name, setup);
  return (await response.json()) as { ok: boolean; code?: string; data?: unknown };
}
