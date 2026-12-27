// Gives a screen one photo, from this phone when it is here.
import { createContext, use, useCallback, useSyncExternalStore } from "react";

import { useKeepLoading } from "../data/use-keep-loading";
import type { Files, OpenedFile } from "./open-files";

/** The signed-in person's photos. Goes around the signed-in screens. */
export const FilesContext = createContext<Files | null>(null);

type Retry = {
  /** For a Try again button. */
  readonly onRetry: () => void;
};

/** Use it in something a screen shows, with a fileId, or the id that `addPhoto` gave. */
export function useFile(id: string): OpenedFile & Retry {
  const files = use(FilesContext);
  if (!files) throw new Error("useFile needs a FilesContext above it.");
  const file = useSyncExternalStore(
    useCallback((onChange) => files.watch(id, onChange), [files, id]),
    () => files.look(id),
  );
  const load = useCallback(() => files.load(id), [files, id]);
  useKeepLoading(load, file.status === "failed" && file.why === "noSignal");
  return { ...file, onRetry: () => void load() };
}
