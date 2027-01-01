// How a screen sends an action that can't wait on the phone, such as one about held money. Trying
// again after no answer is the same request, so the server does it once.
import type { ActionInput } from "@questing/shared/action";
import { randomUUID } from "expo-crypto";
import { createContext, use, useCallback, useRef, useState } from "react";

import type { ActionName, ContractOf } from "../actions/contracts";
import type { Send, SendResult } from "../actions/send";

/** The app's one `send`, with the sign-in in use now. */
export const SendContext = createContext<Send | null>(null);

/** After these it may have run, or was never looked at. So the next try must be the same request. */
const sameNextTime: ReadonlySet<string> = new Set([
  "no_signal",
  "server_error",
  "still_running",
  "too_many_tries",
  "not_signed_in",
  "update_needed",
  "not_checked_yet",
  "check_not_agreed",
]);

interface Try<Name extends ActionName> {
  readonly input: string;
  readonly tap: { readonly requestId: string; readonly happenedAt: string };
  /** Null when it isn't on its way. */
  answer: Promise<SendResult<ContractOf<Name>>> | null;
}

export function useAction<Name extends ActionName>(name: Name) {
  const send = use(SendContext);
  if (!send) throw new Error("useAction needs a SendContext above it.");
  const last = useRef<Try<Name> | null>(null);
  const [isSending, setIsSending] = useState(false);

  /** Never rejects. A second tap while it is on its way gets the same answer. */
  const run = useCallback(
    (input: ActionInput<ContractOf<Name>>): Promise<SendResult<ContractOf<Name>>> => {
      const text = JSON.stringify(input);
      if (last.current?.input !== text) {
        const tap = { requestId: randomUUID(), happenedAt: new Date().toISOString() };
        last.current = { input: text, tap, answer: null };
      }
      const now = last.current;
      if (now.answer) return now.answer;

      const sendIt = async () => {
        setIsSending(true);
        const answer = await send(name, input, now.tap);
        now.answer = null;
        // A newer try may have started. Then this answer changes nothing for that one.
        if (last.current === now) {
          if (answer.ok || !sameNextTime.has(answer.code)) last.current = null;
          setIsSending(false);
        }
        return answer;
      };
      now.answer = sendIt();
      return now.answer;
    },
    [send, name],
  );

  return { run, isSending };
}
