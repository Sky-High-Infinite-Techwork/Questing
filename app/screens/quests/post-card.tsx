// One post on the Posted side: its picture, what it is, and a line on where it stands.
import type { PostCard as Post } from "@questing/shared/actions/posting";
import { isJobType } from "@questing/shared/job-types";
import { type ReactNode, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { Text } from "../../theme/text";
import { useTheme } from "../../theme/theme";
import { JobPicture } from "../../ui/job-picture";
import { QuestsIcon } from "./icons";
import { CancelPost } from "./later-parts";
import { aboutWords, type Standing, standingOf } from "./post-words";

interface FrameProps {
  title: string;
  about: string;
  /** Undefined when this app doesn't know the kind of work yet, or can't read the post. */
  jobType?: string | undefined;
  standing: Pick<Standing, "words" | "color">;
  /** What a tap on the card does, in full for a screen reader. Without it the card only shows. */
  open?: { label: string; onPress: () => void };
  /** At the end of the status line. */
  action?: { label: string; about: string; onPress: () => void };
  /** Under the status line, such as its buttons. */
  children?: ReactNode;
}

export function PostFrame({ title, about, jobType, standing, open, action, children }: FrameProps) {
  const { card, colors } = useTheme();
  const [isPressed, setIsPressed] = useState(false);
  const press = {
    disabled: !open,
    onPress: open?.onPress,
    onPressIn: () => {
      setIsPressed(true);
    },
    onPressOut: () => {
      setIsPressed(false);
    },
  };
  return (
    // The whole card takes the tap. A screen reader gets the top of it as the button.
    <Pressable
      {...press}
      accessible={false}
      style={[card, styles.card, isPressed && styles.pressed]}
    >
      <Pressable
        {...press}
        accessible
        accessibilityRole={open ? "button" : "text"}
        accessibilityLabel={`${open?.label ?? title}. ${about}`}
        accessibilityState={{ disabled: false }}
        style={styles.top}
      >
        {jobType !== undefined && isJobType(jobType) && (
          <JobPicture jobType={jobType} width={56} height={56} radius={18} />
        )}
        <View style={styles.words}>
          <Text kind="button" weight="heavy">
            {title}
          </Text>
          <Text kind="small" color="muted">
            {about}
          </Text>
        </View>
        {open && <QuestsIcon name="right" color={colors.muted} size={16} />}
      </Pressable>
      <View style={[styles.status, { borderTopColor: colors.line }]}>
        <View style={[styles.dot, { backgroundColor: colors[standing.color] }]} />
        <Text kind="small" weight="bold" color={standing.color} style={styles.standing}>
          {standing.words}
        </Text>
        {action && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={action.about}
            onPress={action.onPress}
            style={({ pressed }) => [styles.action, pressed && styles.pressed]}
          >
            <Text kind="small" weight="heavy" color="accentText">
              {action.label}
            </Text>
          </Pressable>
        )}
      </View>
      {children}
    </Pressable>
  );
}

interface Props {
  post: Post;
  now: Date;
  onOpen: (questId: string) => void;
  /** Opens the post on its day and time, because that day has passed. */
  onPickTime: (questId: string) => void;
}

export function PostCard({ post, now, onOpen, onPickTime }: Props) {
  const { questId, title } = post;
  const standing = standingOf(post, now);
  return (
    <PostFrame
      title={title}
      about={aboutWords(post, now)}
      jobType={post.jobType}
      standing={standing}
      open={{
        label: `Open ${title}`,
        onPress: () => {
          onOpen(questId);
        },
      }}
      {...(standing.isPast && {
        action: {
          label: "Pick a new one",
          about: `Pick a new time for ${title}`,
          onPress: () => {
            onPickTime(questId);
          },
        },
      })}
    >
      <CancelPost />
    </PostFrame>
  );
}

const styles = StyleSheet.create({
  card: { padding: 16, gap: 12 },
  pressed: { opacity: 0.85 },
  top: { flexDirection: "row", alignItems: "center", gap: 12 },
  words: { flex: 1, gap: 2 },
  status: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 36,
    paddingTop: 8,
    borderTopWidth: 1,
  },
  dot: { width: 7, height: 7, borderRadius: 4 },
  standing: { flex: 1 },
  // Tall enough to tap, without making its row taller than the others.
  action: { minHeight: 44, marginVertical: -8, justifyContent: "center", paddingLeft: 8 },
});
