// What the map shows under its pins: the plain style first, and the whole one once it has arrived.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { type MapStyle, prepareMapFiles, withOwnFiles } from "./map-files";
import { getMapPicture, type MapPicture, plainStyles } from "./map-picture";
import type { MapLook } from "./places";

export interface ShownPicture {
  /** What to draw now. Null for the moment before the map's own letters are on the phone. */
  readonly mapStyle: MapStyle | null;
  /** "noLetters" means the phone couldn't keep the map's letters, so the map can't start. */
  readonly status: "asking" | "noLetters" | MapPicture["status"];
  /** Asks again, unless the whole picture is there already. It never rejects. */
  readonly load: () => Promise<void>;
}

/** It asks the server for nothing until the map has started, and then once for each look. */
export function useMapPicture(serverUrl: string, look: MapLook, hasStarted: boolean): ShownPicture {
  const [found, setFound] = useState<Partial<Record<MapLook, MapPicture>>>({});
  /** Null when they couldn't be put there. */
  const [folder, setFolder] = useState<string | null>();
  const loading = useRef<Partial<Record<MapLook, Promise<void> | undefined>>>({});
  const isReady = useRef<Partial<Record<MapLook, boolean>>>({});

  const load = useCallback(() => {
    const get = async () => {
      const picture = await getMapPicture(serverUrl, look);
      isReady.current[look] = picture.status === "ready";
      setFound((before) => ({ ...before, [look]: picture }));
    };
    return prepareMapFiles()
      .catch(() => null)
      .then((files) => {
        setFolder(files);
        if (files === null || !hasStarted || isReady.current[look]) return;
        return (loading.current[look] ??= get().finally(() => {
          loading.current[look] = undefined;
        }));
      });
  }, [serverUrl, look, hasStarted]);

  useEffect(() => void load(), [load]);

  const picture = found[look];
  const style = (picture && "style" in picture && picture.style) || plainStyles[look];
  // The plain style needs the letters too: the pins' words are drawn with them.
  const mapStyle = useMemo(() => (folder ? withOwnFiles(style, folder) : null), [style, folder]);
  const status = folder === null ? "noLetters" : (picture?.status ?? "asking");
  return { mapStyle, status, load };
}
