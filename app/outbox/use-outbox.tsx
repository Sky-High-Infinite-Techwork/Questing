// Gives screens the signed-in person's outbox, and what is waiting in it.
import {
  createContext,
  type ReactNode,
  use,
  useEffect,
  useMemo,
  useSyncExternalStore,
} from "react";

import { onGoodMoment } from "./good-moments";
import type { QueuedAction } from "./kinds";
import type { Outbox } from "./outbox";
import type { Waiting } from "./states";
import { wakeWhileWaiting } from "./while-closed";

const OutboxContext = createContext<Outbox | null>(null);

/** Goes around the signed-in screens. It also tries again at each good moment. */
export function OutboxProvider({ outbox, children }: { outbox: Outbox; children: ReactNode }) {
  useEffect(() => onGoodMoment(outbox.tryNow), [outbox]);
  useEffect(() => wakeWhileWaiting(outbox), [outbox]);

  return <OutboxContext value={outbox}>{children}</OutboxContext>;
}

export function useOutbox(): Outbox {
  const outbox = use(OutboxContext);
  if (!outbox) throw new Error("useOutbox needs an OutboxProvider above it.");
  return outbox;
}

interface Filter {
  readonly questId?: string;
  readonly action?: QueuedAction;
}

/** What is on the phone and not on the server yet, oldest first. */
export function useWaiting({ questId, action }: Filter = {}): readonly Waiting[] {
  const outbox = useOutbox();
  const all = useSyncExternalStore(outbox.subscribe, outbox.list);
  return useMemo(
    () =>
      all.filter(
        (waiting) =>
          (questId === undefined || waiting.questId === questId) &&
          (action === undefined || waiting.action === action),
      ),
    [all, questId, action],
  );
}
