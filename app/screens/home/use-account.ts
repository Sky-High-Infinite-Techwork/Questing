// Keeps the account on Home up to date: when Home comes into sight, when a person pulls it down, and
// by itself once the signal is back.
import type { Action, ActionInput, ActionResult } from "@questing/shared/action";
import type { loadMyAccount } from "@questing/shared/actions/accounts";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { AppState } from "react-native";

/** Never rejects. No signal is an answer too. */
type Load<A extends Action> = (
  input: ActionInput<A>,
) => Promise<ActionResult<A> | { ok: false; code: "no_signal"; message: string }>;

export type LoadAccount = Load<typeof loadMyAccount>;
export type Account = Extract<Awaited<ReturnType<LoadAccount>>, { ok: true }>["data"];

/** The phone cannot tell us when its signal is back, so Home asks again this often. */
const RETRY = 30_000;

interface Setup {
  load: LoadAccount;
  onLoaded: (account: Account) => void;
  isPaused: boolean;
}

interface News {
  /** How the last try went. Null until the first one ends. */
  last: "loaded" | "no signal" | "failed" | null;
  /** True from a pull until its answer. The other tries are quiet. */
  isPulled: boolean;
  onPull: () => void;
}

export function useAccount({ load, onLoaded, isPaused }: Setup): News {
  const [last, setLast] = useState<News["last"]>(null);
  const [isPulled, setIsPulled] = useState(false);
  const isLoading = useRef(false);
  const isGone = useRef(false);

  const refresh = useEffectEvent(() => {
    if (isLoading.current) return; // The answer on its way does for both.
    isLoading.current = true;
    void load({}).then((answer) => {
      isLoading.current = false;
      // Someone else may be signed in by now, so a late answer is dropped.
      if (isGone.current) return;
      setIsPulled(false);
      if (answer.ok) {
        setLast("loaded");
        onLoaded(answer.data);
      } else {
        setLast(answer.code === "no_signal" ? "no signal" : "failed");
      }
    });
  });

  useEffect(() => {
    isGone.current = false;
    return () => {
      isGone.current = true;
    };
  }, []);

  useEffect(() => {
    if (isPaused) return;
    refresh();
    const change = AppState.addEventListener("change", (state) => {
      if (state === "active") refresh();
    });
    return () => {
      change.remove();
    };
  }, [isPaused]);

  useEffect(() => {
    if (isPulled) refresh();
  }, [isPulled]);

  useEffect(() => {
    if (isPaused || last !== "no signal") return;
    const timer = setInterval(() => {
      refresh();
    }, RETRY);
    return () => {
      clearInterval(timer);
    };
  }, [isPaused, last]);

  return {
    last,
    isPulled,
    onPull: () => {
      setIsPulled(true);
    },
  };
}
