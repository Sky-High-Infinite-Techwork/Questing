// The small line that says which commit the app and the test site are. Only the test app shows it.
import { setStringAsync } from "expo-clipboard";
import { useEffect, useState } from "react";
import { AccessibilityInfo, Pressable } from "react-native";

import { Text } from "../theme/text";
import { useBuildInfo } from "./build-info";
import type { ServerState } from "./server-check";

const copiedShowsFor = 1500;

export function BuildLine() {
  const info = useBuildInfo();
  const [isCopied, setIsCopied] = useState(false);

  useEffect(() => {
    if (!isCopied) return;
    const timer = setTimeout(() => {
      setIsCopied(false);
    }, copiedShowsFor);
    return () => {
      clearTimeout(timer);
    };
  }, [isCopied]);

  if (!info) return null;
  const { appCommit, server, checkAgain } = info;
  const commits = `App ${shorten(appCommit)} · ${serverWords(server, appCommit)}`;
  const siteNews = server && newsAboutSite[server.is];
  const triesAgain = server?.is === "no_answer";

  const copy = async () => {
    try {
      await setStringAsync(commits);
    } catch {
      return; // The phone said no, so the line must not say "Copied".
    }
    setIsCopied(true);
    AccessibilityInfo.announceForAccessibility("Copied");
  };

  return (
    <Pressable
      onPress={() => {
        if (triesAgain) checkAgain();
        else void copy();
      }}
      accessibilityRole="button"
      accessibilityLabel={siteNews ?? spellOut(commits, [appCommit, serverCommit(server)])}
      accessibilityHint={triesAgain ? undefined : "Copies both versions"}
      style={({ pressed }) => ({
        minHeight: 44,
        justifyContent: "center",
        opacity: pressed ? 0.6 : 1,
      })}
    >
      <Text kind="caption" color="muted" style={{ textAlign: "center" }}>
        {isCopied ? "Copied" : (siteNews ?? commits)}
      </Text>
    </Pressable>
  );
}

/** Said in place of the commits while the test site can't give its own. */
const newsAboutSite: Partial<Record<ServerState["is"], string>> = {
  waking: "The test site is waking up. This can take a minute.",
  no_answer: "The test site didn't answer. Tap to try again.",
};

function serverWords(server: ServerState | null, appCommit: string): string {
  if (!server) return "No test site yet";
  if (server.is === "no_signal") return "Server: no signal";
  if (server.is !== "answered") return "Server …";
  const words = `Server ${shorten(server.commit)}`;
  return server.commit === appCommit ? words : `${words} (different versions)`;
}

function serverCommit(server: ServerState | null): string {
  return server?.is === "answered" ? server.commit : "";
}

/** The short form of a commit. Words like "local" stay whole. */
function shorten(commit: string): string {
  return isCommit(commit) ? commit.slice(0, 7) : commit;
}

function isCommit(commit: string): boolean {
  return /^[0-9a-f]{40}$/.test(commit);
}

/** Makes a screen reader say each letter and number, not a made-up word. */
function spellOut(line: string, commits: string[]): string {
  return commits
    .filter(isCommit)
    .map(shorten)
    .reduce(
      (words, id) => words.replaceAll(id, id.toUpperCase().split("").join(" ")),
      line.replace(" ·", ","),
    )
    .replace("…", "is being checked");
}
