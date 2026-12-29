// The Quests tab: what a person works on, and what they posted.
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useNow } from "../../look/use-view";
import { Text } from "../../theme/text";
import { useTheme } from "../../theme/theme";
import { StatusLine } from "../../ui/status-line";
import { QuestsIcon } from "./icons";
import { WaitingOffers, WorkingSide } from "./later-parts";
import { type PostedLinks, PostedSide } from "./posted-side";
import { updateOf, usePosted } from "./use-posted";

export type Side = "working" | "posted";

interface Props extends PostedLinks {
  side: Side;
  onSide: (side: Side) => void;
  onFindWork: () => void;
  /** Room at the end, so the last card scrolls clear of the tab bar. */
  endSpace: number;
  /** Set while Quests is out of sight. */
  isPaused: boolean;
}

export function Quests({ side, onSide, onFindWork, endSpace, isPaused, ...links }: Props) {
  const { colors } = useTheme();
  const { top } = useSafeAreaInsets();
  const now = useNow(isPaused);
  // Loaded on both sides, so Posted is there at once.
  const posted = usePosted();
  const isPosted = side === "posted";

  return (
    <ScrollView
      testID="quests"
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={[styles.screen, { paddingTop: top + 14, paddingBottom: endSpace }]}
      {...(isPosted && {
        refreshControl: (
          <RefreshControl
            refreshing={posted.isPulled}
            onRefresh={posted.onPull}
            tintColor={colors.accentText}
            colors={[colors.accentText]}
            progressViewOffset={top}
          />
        ),
      })}
    >
      <Header onPostQuest={links.onPostQuest} />
      <Sides side={side} onSide={onSide} />
      {isPosted ? (
        <>
          <StatusLine {...updateOf(posted)} />
          <PostedSide posted={posted} now={now} {...links} />
        </>
      ) : (
        <WorkingSide onFindWork={onFindWork} />
      )}
    </ScrollView>
  );
}

function Header({ onPostQuest }: { onPostQuest: () => void }) {
  const { colors, textScale } = useTheme();
  const size = 35 * textScale;
  return (
    <View style={styles.header}>
      <Text
        kind="screenTitle"
        accessibilityRole="header"
        style={[
          styles.title,
          { fontSize: size, lineHeight: size * 1.1, letterSpacing: size * -0.025 },
        ]}
      >
        Your quests
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Post a quest"
        hitSlop={2}
        onPress={onPostQuest}
        style={({ pressed }) => [
          styles.post,
          { backgroundColor: colors.primary, opacity: pressed ? 0.85 : 1 },
        ]}
      >
        <QuestsIcon name="plus" color={colors.onPrimary} size={15} />
        <Text weight="bold" color="onPrimary">
          Post
        </Text>
      </Pressable>
    </View>
  );
}

function Sides({ side, onSide }: Pick<Props, "side" | "onSide">) {
  const { colors } = useTheme();
  const tab = (name: Side, words: string) => {
    const isPicked = side === name;
    return (
      <Pressable
        accessibilityRole="tab"
        accessibilityState={{ selected: isPicked }}
        hitSlop={{ top: 4, bottom: 4 }}
        onPress={() => {
          onSide(name);
        }}
        style={[
          styles.tab,
          isPicked && {
            backgroundColor: colors.surface,
            boxShadow: colors.cardShadow,
          },
        ]}
      >
        <Text weight="bold">{words}</Text>
        {name === "posted" && <WaitingOffers />}
      </Pressable>
    );
  };
  return (
    <View
      accessibilityRole="tablist"
      accessibilityLabel="Your side"
      style={[styles.tabs, { backgroundColor: colors.segment, borderColor: colors.line }]}
    >
      {tab("working", "Working")}
      {tab("posted", "Posted")}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flexGrow: 1, paddingHorizontal: 18, gap: 14 },
  header: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 44 },
  title: { flex: 1 },
  post: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 40,
    paddingHorizontal: 14,
    borderRadius: 12,
  },
  tabs: { flexDirection: "row", padding: 4, borderRadius: 14, borderWidth: 1 },
  tab: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    minHeight: 40,
    borderRadius: 10,
  },
});
