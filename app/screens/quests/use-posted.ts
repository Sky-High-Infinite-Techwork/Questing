// The person's own posts: the first page of the live ones and of the finished ones.
import { useCallback } from "react";

import { useRead, useReads } from "../../data/use-read";
import { useOutbox } from "../../outbox/use-outbox";

export type Posted = ReturnType<typeof usePosted>;

export function usePosted() {
  const reads = useReads();
  const outbox = useOutbox();
  const active = useRead("listMyPosts", { show: "active", cursor: null });
  const finished = useRead("listMyPosts", { show: "finished", cursor: null });

  const pullActive = active.onPull;
  const pullFinished = finished.onPull;
  const onPull = useCallback(() => {
    pullActive();
    pullFinished();
    // The later pages too. One that fails says so in its own place.
    reads.refresh(["listMyPosts"]).catch(() => undefined);
    outbox.tryNow();
  }, [outbox, pullActive, pullFinished, reads]);

  return { active, finished, isPulled: active.isPulled || finished.isPulled, onPull };
}

type List = Posted["active"];

/** How the last update of both lists went, as one line. */
export function updateOf({ active, finished }: Posted) {
  const updates = [updateOfOne(active), updateOfOne(finished)];
  const status =
    (["noSignal", "failed", "updating"] as const).find((one) => updates.includes(one)) ?? null;
  const saved = [active, finished].flatMap((list) =>
    list.status === "ready" && list.savedAt ? [list.savedAt.getTime()] : [],
  );
  return { status, ...(saved.length > 0 && { savedAt: new Date(Math.min(...saved)) }) };
}

function updateOfOne(list: List) {
  if (list.status === "ready") return list.update;
  // A first load that failed shows its own card. The line only adds that there is no signal.
  return list.status === "failed" && list.why === "noSignal" ? "noSignal" : null;
}
