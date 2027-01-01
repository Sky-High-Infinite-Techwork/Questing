// The posts that are finished, canceled or expired, as rows in one card.
import type { PostCard } from "@questing/shared/actions/posting";
import { Pressable, StyleSheet, View } from "react-native";

import { Text } from "../../theme/text";
import { useTheme } from "../../theme/theme";
import { Icon } from "../../ui/icon";
import { dayWords } from "../../ui/job-words";
import { QuestsIcon } from "./icons";
import { BookAgain } from "./later-parts";
import { expiredWords } from "./post-words";

interface Props {
  posts: readonly PostCard[];
  now: Date;
  onOpen: (questId: string) => void;
  onPostAgain: (questId: string) => void;
}

export function DonePosts({ posts, now, onOpen, onPostAgain }: Props) {
  const { card, colors } = useTheme();
  return (
    <View style={[card, styles.card]}>
      {posts.map((post, index) => (
        <View
          key={post.questId}
          style={[styles.line, index > 0 && { borderTopWidth: 1, borderTopColor: colors.line }]}
        >
          <Row post={post} now={now} onOpen={onOpen} />
          {post.endedBecause && <PostAgain post={post} onPress={onPostAgain} />}
          <BookAgain />
        </View>
      ))}
    </View>
  );
}

function Row({ post, now, onOpen }: Pick<Props, "now" | "onOpen"> & { post: PostCard }) {
  const { colors } = useTheme();
  const isDone = post.status === "done";
  const day = dayWords(post.startsAt, now);
  const about = isDone
    ? [post.hiredFirstName, day].filter((words) => words !== null).join(" · ")
    : (expiredWords(post) ?? `${day} · Canceled`);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open ${post.title}. ${isDone ? "Done. " : ""}${about}`}
      onPress={() => {
        onOpen(post.questId);
      }}
      style={({ pressed }) => [styles.row, { opacity: pressed ? 0.85 : 1 }]}
    >
      <View
        style={[styles.tile, { backgroundColor: isDone ? colors.goodSoft : colors.surfaceSoft }]}
      >
        {isDone ? (
          <Icon name="check" color={colors.good} size={18} />
        ) : (
          <QuestsIcon name="close" color={colors.muted} size={18} />
        )}
      </View>
      <View style={styles.words}>
        <Text kind="label" weight="bold">
          {post.title}
        </Text>
        <Text kind="small" color="muted">
          {about}
        </Text>
      </View>
    </Pressable>
  );
}

function PostAgain({ post, onPress }: { post: PostCard; onPress: (questId: string) => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Post ${post.title} again`}
      onPress={() => {
        onPress(post.questId);
      }}
      style={({ pressed }) => [styles.again, { opacity: pressed ? 0.85 : 1 }]}
    >
      <Text kind="small" weight="heavy" color="accentText">
        Post again
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { paddingHorizontal: 14 },
  line: { flexDirection: "row", alignItems: "center", gap: 12 },
  row: { flex: 1, flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12 },
  tile: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  words: { flex: 1, gap: 2 },
  again: { minHeight: 44, justifyContent: "center" },
});
