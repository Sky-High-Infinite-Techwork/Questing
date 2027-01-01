// Quest details, the screen a worker reads before they apply: what the job is, when, where, and what
// it pays. The buttons and the other sections' parts go in places.tsx.
import { metersBetween } from "@questing/shared/distance";
import { type ReactNode, useEffect, useEffectEvent, useState } from "react";
import { StyleSheet, View } from "react-native";

import { useRead } from "../../data/use-read";
import { readQuietly } from "../../location/read-quietly";
import { JobScreen } from "../../look/job-screen";
import { useNow } from "../../look/use-view";
import { Text } from "../../theme/text";
import { useTheme } from "../../theme/theme";
import { useAnnounce } from "../../ui/announce";
import { Button } from "../../ui/button";
import { GlassButton } from "../../ui/glass-button";
import { Icon } from "../../ui/icon";
import { Bone, Skeleton } from "../../ui/skeleton";
import { LoadProblem } from "../../ui/states";
import { StatusLine } from "../../ui/status-line";
import { words } from "../../ui/words";
import { Details } from "./details";
import { buttonsFor, places, type Quest as QuestData } from "./places";

interface Props {
  questId: string;
  /** The signed-in person. Their own quest opens as their post instead. */
  ownId: string | null;
  onOwn: () => void;
  onBack: () => void;
  onFindWork: () => void;
  /** Set while the screen is out of sight. */
  isPaused: boolean;
}

export function Quest({ questId, ownId, onOwn, onBack, onFindWork, isPaused }: Props) {
  const read = useRead("loadQuest", { questId });
  const now = useNow(isPaused);
  const isOwn = read.status === "ready" && read.data.posterId === ownId;
  const quest = read.status === "ready" && !isOwn ? read.data : null;
  const openOwn = useEffectEvent(onOwn);
  useEffect(() => {
    if (isOwn) openOwn();
  }, [isOwn]);
  const milesAway = useMilesAway(quest, isPaused);

  let shown: ReactNode = null;
  switch (read.status) {
    case "opening":
      break;
    case "loading":
      shown = <Loading />;
      break;
    case "failed":
      shown = (
        <View style={styles.message}>
          {read.why === "noSignal" ? (
            <StatusLine status="noSignal" own={words.needsSignal} />
          ) : (
            <LoadProblem what="this quest" />
          )}
        </View>
      );
      break;
    case "gone":
      shown = <Gone />;
      break;
    case "ready": {
      if (!quest) break;
      // A quiet refresh says nothing. One that was pulled does.
      const status = read.isPulled ? "updating" : read.update === "updating" ? null : read.update;
      shown = (
        <>
          {status && (
            <View style={styles.message}>
              <StatusLine
                status={status}
                {...(read.savedAt && { savedAt: read.savedAt })}
                {...(status === "noSignal" && { own: words.savedHere })}
              />
            </View>
          )}
          <Details quest={quest} now={now} milesAway={milesAway} />
        </>
      );
    }
  }

  return (
    <JobScreen
      jobType={quest && quest.jobType}
      title={
        <GlassButton
          label="Back"
          onPress={onBack}
          icon={(color) => <Icon name="back" color={color} size={21} />}
        />
      }
      actions={
        quest && (
          <View style={styles.actions}>
            <places.Save quest={quest} />
            <places.Safety quest={quest} />
            <places.Report quest={quest} />
          </View>
        )
      }
      buttons={
        read.status === "gone" ? (
          <Button label="Find work" onPress={onFindWork} />
        ) : (
          quest && buttonsFor(quest)
        )
      }
      isPaused={isPaused}
      refresh={{ isRunning: read.isPulled, onPull: read.onPull }}
    >
      {shown}
    </JobScreen>
  );
}

const METERS_IN_A_MILE = 1609.344;

/** How far the job is, worked out on the phone. Null unless the person already shares their location. */
function useMilesAway(quest: QuestData | null, isPaused: boolean): number | null {
  const [here, setHere] = useState<Awaited<ReturnType<typeof readQuietly>>>(null);
  useEffect(() => {
    if (isPaused) return;
    let isShown = true;
    void readQuietly().then((position) => {
      if (isShown) setHere(position);
    });
    return () => {
      isShown = false;
    };
  }, [isPaused]);
  if (!quest || !here) return null;
  const meters = metersBetween(here, quest.exactPlace ?? quest.roughSpot);
  // The rough spot is only right to about half a mile, so nothing closer than 1 can be promised.
  return Math.max(1, Math.round(meters / METERS_IN_A_MILE));
}

function Loading() {
  return (
    <View style={styles.loading}>
      <Skeleton label="Loading this quest">
        <Bone width="70%" height={30} />
        <Bone width="45%" height={64} />
        <Bone height={120} radius={20} />
        <Bone height={56} radius={18} />
      </Skeleton>
    </View>
  );
}

const goneWords = "This quest is no longer up.";

function Gone() {
  const { colors } = useTheme();
  useAnnounce(goneWords);
  return (
    <View
      accessible
      accessibilityLiveRegion="polite"
      style={[styles.message, styles.gone, { backgroundColor: colors.helpSoft }]}
    >
      <Icon name="warning" color={colors.help} size={16} />
      <Text kind="small" weight="semibold" color="help" style={styles.goneWords}>
        {goneWords}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  actions: { flexDirection: "row", gap: 8 },
  message: { marginHorizontal: 18, marginBottom: 14 },
  loading: { paddingHorizontal: 18 },
  gone: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 14,
  },
  goneWords: { flexShrink: 1 },
});
