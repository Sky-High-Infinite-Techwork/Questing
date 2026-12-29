// Gives a screen one read: what the phone saved at once, then the server's answer, kept up to date
// while the screen is in sight.
import type { ActionInput, ActionResult } from "@questing/shared/action";
import { createContext, use, useCallback, useState, useSyncExternalStore } from "react";

import type { ActionName, ContractOf } from "../actions/contracts";
import { inputText } from "./answers";
import type { Read, Reads } from "./open-reads";
import { useKeepLoading } from "./use-keep-loading";

/** The signed-in person's reads. Goes around the signed-in screens. */
export const ReadsContext = createContext<Reads | null>(null);

/** For loading reads again with `refresh`, after an action changed what they show. */
export function useReads(): Reads {
  const reads = use(ReadsContext);
  if (!reads) throw new Error("useReads needs a ReadsContext above it.");
  return reads;
}

type Answer<Name extends ActionName> = Extract<
  ActionResult<ContractOf<Name>>,
  { ok: true }
>["data"];

type Pull = {
  /** True from a pull until its answer. The other tries are quiet. */
  readonly isPulled: boolean;
  /** For a pull, and for a Try again button. */
  readonly onPull: () => void;
};

/** Use it in a screen, or in something a screen shows. */
export function useRead<Name extends ActionName>(
  name: Name,
  input: ActionInput<ContractOf<Name>>,
): Read<Answer<Name>> & Pull {
  const reads = useReads();
  const text = inputText(name, input);
  const read = useSyncExternalStore(
    useCallback((onChange) => reads.watch(name, text, onChange), [reads, name, text]),
    () => reads.look(name, text),
  ) as Read<Answer<Name>>; // It was checked against this read's own contract, which types can't follow.
  const load = useCallback(() => reads.load(name, text), [reads, name, text]);

  const hasNoSignal =
    (read.status === "ready" && read.update === "noSignal") ||
    (read.status === "failed" && read.why === "noSignal");
  useKeepLoading(load, hasNoSignal);

  /** The load that was pulled. Another read's screen was never pulled. */
  const [pulled, setPulled] = useState<typeof load | null>(null);
  const onPull = useCallback(() => {
    setPulled(() => load);
    void load().then(() => {
      setPulled((now) => (now === load ? null : now));
    });
  }, [load]);

  return { ...read, isPulled: pulled === load, onPull };
}
