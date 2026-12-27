// Knows which build this is, and checks the test site from the moment the app opens.
import Constants from "expo-constants";
import { createContext, type ReactNode, use, useEffect, useMemo, useState } from "react";
import { AppState } from "react-native";

import { createServerCheck, type ServerState } from "./server-check";

interface BuildInfo {
  readonly appCommit: string;
  /** Null when this build was given no server address. */
  readonly server: ServerState | null;
  readonly checkAgain: () => void;
}

/** Null in the real app, which shows none of this. */
const BuildInfoContext = createContext<BuildInfo | null>(null);

export function useBuildInfo(): BuildInfo | null {
  return use(BuildInfoContext);
}

/** What app.config.ts put in this build. */
function readBuild() {
  const extra: Record<string, unknown> = Constants.expoConfig?.extra ?? {};
  return {
    isTestApp: extra.site === "test",
    appCommit: typeof extra.commit === "string" ? extra.commit : "unknown",
    serverUrl: typeof extra.serverUrl === "string" ? extra.serverUrl : null,
  };
}

export function BuildInfoProvider({ children }: { children: ReactNode }) {
  const [{ isTestApp, appCommit, serverUrl }] = useState(readBuild);
  const [server, setServer] = useState<ServerState>({ is: "checking" });
  const check = useMemo(
    () =>
      isTestApp && serverUrl !== null
        ? createServerCheck({ serverUrl, appCommit, onChange: setServer })
        : null,
    [isTestApp, appCommit, serverUrl],
  );

  useEffect(() => {
    if (!check) return;
    check.start();
    // The site may have changed or fallen asleep while the app was out of sight.
    const watching = AppState.addEventListener("change", (state) => {
      if (state === "active") check.start();
    });
    return () => {
      watching.remove();
      check.stop();
    };
  }, [check]);

  const info = useMemo<BuildInfo | null>(
    () =>
      isTestApp ? { appCommit, server: check && server, checkAgain: () => check?.start() } : null,
    [isTestApp, appCommit, check, server],
  );
  return <BuildInfoContext value={info}>{children}</BuildInfoContext>;
}
