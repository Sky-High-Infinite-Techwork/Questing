// Gives a screen the signed-in person's store, and one small thing it keeps there.
import { createContext, use, useCallback, useEffect, useEffectEvent, useState } from "react";
import type { z } from "zod";

import { keep, type KeepResult, readKept } from "./kept";
import type { Store } from "./people-store";

export const StoreContext = createContext<Store | null>(null);

export function useStore(): Store {
  const store = use(StoreContext);
  if (!store) throw new Error("useStore needs a StoreContext with an open store above it.");
  return store;
}

type Reading<Value> =
  | { status: "opening" }
  /** Null when nothing is kept. */
  | { status: "ready"; value: Value | null }
  | { status: "failed" };

export type Kept<Value> = Reading<Value> & {
  /** Null forgets it. The value changes only once the phone has saved it. */
  readonly save: (value: Value | null) => Promise<KeepResult>;
};

interface Options<Value> {
  /** How long to keep it after the last save. */
  readonly days: number;
  /** What it must look like. Something an older app kept that no longer fits is left out. */
  readonly schema: z.ZodType<Value>;
}

/** Give each thing its own name, starting with the section, such as "posting.draft". One screen uses it. */
export function useKept<Value>(name: string, { days, schema }: Options<Value>): Kept<Value> {
  const store = useStore();
  const [reading, setReading] = useState<Reading<Value>>({ status: "opening" });
  const read = useEffectEvent(() => readKept(store, name, schema));

  useEffect(() => {
    let isCurrent = true;
    const show = (next: Reading<Value>) => {
      if (isCurrent) setReading(next);
    };
    show({ status: "opening" });
    read().then(
      (value) => {
        show({ status: "ready", value });
      },
      () => {
        show({ status: "failed" });
      },
    );
    return () => {
      isCurrent = false;
    };
  }, [store, name]);

  const save = useCallback(
    async (value: Value | null) => {
      const result = await keep(store, name, value, days);
      if (result === "saved") setReading({ status: "ready", value });
      return result;
    },
    [store, name, days],
  );

  return { ...reading, save };
}
