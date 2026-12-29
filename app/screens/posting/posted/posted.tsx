// What someone sees right after they post: who gets the quest now, or that it waits for a signal.
import type { QuestDetails } from "@questing/shared/actions/posting";
import { isJobType } from "@questing/shared/job-types";
import { useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";

import type { Waiting } from "../../../outbox/states";
import { useWaiting } from "../../../outbox/use-outbox";
import type { Colors } from "../../../theme/colors";
import { Text } from "../../../theme/text";
import { useTheme } from "../../../theme/theme";
import { useAnnounce } from "../../../ui/announce";
import { Arrive } from "../../../ui/arrive";
import { Button } from "../../../ui/button";
import { Icon, type IconName } from "../../../ui/icon";
import { JobPicture } from "../../../ui/job-picture";
import { dollars, whenWords } from "../../../ui/job-words";
import { words } from "../../../ui/words";
import { liveWords, type Said, waitingWords } from "./posted-words";

interface Props {
  /** Its id in the outbox. The form opens this once the first try has ended, one way or the other. */
  outboxId: number;
  quest: QuestDetails;
  /** The first names of the people picked for it, in the order they were picked. */
  names: readonly string[];
  /** Opens Your quests on the Posted side. */
  onSeeQuests: () => void;
  onHome: () => void;
}

export function Posted({ outboxId, quest, names, onSeeQuests, onHome }: Props) {
  const { colors } = useTheme();
  const { top, bottom } = useSafeAreaInsets();
  // Once it went through, the outbox lets go of it.
  const waiting = useWaiting({ action: "postQuest" }).find(({ id }) => id === outboxId);
  const { at, title, line } = describe(waiting, quest, names);
  const { icon, color, ring } = badges[at];
  useAnnounce(`${title} ${line}`);

  return (
    <ScrollView
      testID="posted"
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={[styles.screen, { paddingTop: top + 63, paddingBottom: bottom + 24 }]}
    >
      {/* A new badge pops in when the signal comes back and the quest goes out. */}
      <Arrive key={at} from="small">
        <View
          style={[
            styles.badge,
            { backgroundColor: colors[color], boxShadow: `0 0 0 10px ${colors[ring]}` },
          ]}
        >
          <Icon name={icon} color={colors.surface} size={40} />
        </View>
      </Arrive>
      <View accessibilityLiveRegion="polite" style={styles.said}>
        <Text kind="screenTitle" accessibilityRole="header" style={styles.centered}>
          {title}
        </Text>
        <Text kind="intro" color="muted" style={[styles.centered, styles.line]}>
          {line}
        </Text>
      </View>
      <QuestCard quest={quest} />
      <View style={styles.buttons}>
        <Button label="See it in Your quests" onPress={onSeeQuests} />
        <Button label="Back to home" kind="second" onPress={onHome} />
      </View>
    </ScrollView>
  );
}

type Badge = { icon: IconName; color: keyof Colors; ring: keyof Colors };

const badges = {
  live: { icon: "check", color: "good", ring: "goodSoft" },
  waiting: { icon: "clock", color: "help", ring: "helpSoft" },
  refused: { icon: "bang", color: "danger", ring: "careSoft" },
} as const satisfies Record<string, Badge>;

function describe(
  waiting: Waiting | undefined,
  quest: QuestDetails,
  names: readonly string[],
): Said & { at: keyof typeof badges } {
  if (!waiting || waiting.state.at === "sent") return { at: "live", ...liveWords(quest, names) };
  if (waiting.state.at === "refused") {
    return { at: "refused", title: "That didn’t send.", line: waiting.state.reason };
  }
  if (waiting.state.at === "failed") {
    return { at: "waiting", title: waitingWords.title, line: words.sendFailed };
  }
  return { at: "waiting", ...waitingWords };
}

function QuestCard({ quest }: { quest: QuestDetails }) {
  const { card } = useTheme();
  const [now] = useState(() => new Date());
  const { title, jobType, startsAt, endsAt } = quest;
  return (
    <View accessible style={[card, styles.card]}>
      {isJobType(jobType) && <JobPicture jobType={jobType} width={44} height={44} radius={13} />}
      <View style={styles.words}>
        <Text kind="label" weight="heavy">
          {title}
        </Text>
        <Text kind="small" color="muted">
          {`${whenWords(startsAt, endsAt, now)} · ${jobType}`}
        </Text>
      </View>
      {quest.kind === "paid" ? (
        <View style={styles.pay}>
          <Text kind="label" weight="heavy">
            {dollars(quest.payCents)}
          </Text>
          <Text kind="small" color="muted">
            {quest.payUnit === "hour" ? "per hour" : "per job"}
          </Text>
        </View>
      ) : (
        <HelpPill />
      )}
    </View>
  );
}

function HelpPill() {
  const { colors } = useTheme();
  return (
    <View style={[styles.pill, { backgroundColor: colors.careSoft }]}>
      <Svg width={14} height={14} viewBox="0 0 24 24">
        <Path
          d="M12 21.2c-.4 0-.7-.1-1-.3C5.6 17.2 2 13.6 2 9.3 2 6 4.5 3.6 7.5 3.6c1.8 0 3.4.9 4.5 2.3 1.1-1.4 2.7-2.3 4.5-2.3C19.5 3.6 22 6 22 9.3c0 4.3-3.6 7.9-9 11.6-.3.2-.6.3-1 .3z"
          fill={colors.care}
        />
      </Svg>
      <Text kind="small" weight="bold" color="care">
        Lend a hand
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flexGrow: 1, alignItems: "center", paddingHorizontal: 24 },
  badge: {
    width: 84,
    height: 84,
    borderRadius: 42,
    alignItems: "center",
    justifyContent: "center",
  },
  said: { alignItems: "center", gap: 16, marginTop: 30 },
  centered: { textAlign: "center" },
  line: { maxWidth: 300 },
  card: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "stretch",
    gap: 12,
    marginTop: 24,
    padding: 14,
  },
  words: { flex: 1, gap: 2 },
  pay: { alignItems: "flex-end" },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 999,
  },
  buttons: { alignSelf: "stretch", gap: 16, marginTop: "auto", paddingTop: 32 },
});
