// The Posted side of Quests: what waits on this phone, then the live posts, then the finished ones.
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { problems } from "../../outbox/problems";
import type { Waiting } from "../../outbox/states";
import { useOutbox, useWaiting } from "../../outbox/use-outbox";
import { Text } from "../../theme/text";
import { Bone, Skeleton } from "../../ui/skeleton";
import { Empty, LoadProblem } from "../../ui/states";
import { useToast } from "../../ui/toast";
import { DonePosts } from "./done-posts";
import { RegularJobs } from "./later-parts";
import { Pages } from "./pages";
import { PostCard } from "./post-card";
import type { Posted } from "./use-posted";
import { WaitingCard } from "./waiting-card";
import { WaitingSheet } from "./waiting-sheet";

export interface PostedLinks {
  onPostQuest: () => void;
  onOpenPost: (questId: string) => void;
  /** Opens the post on its day and time, because that day has passed. */
  onPickTime: (questId: string) => void;
  /** Starts a new post from one that ended with nobody booked. */
  onPostAgain: (questId: string) => void;
  /** Opens a post that is still on this phone in the form. Its id is the outbox's. */
  onChangeWaiting: (id: number) => void;
  onVerifyId: () => void;
}

interface Props extends PostedLinks {
  posted: Posted;
  now: Date;
}

export function PostedSide({ posted, now, ...links }: Props) {
  const { onPostQuest, onOpenPost, onPickTime, onPostAgain } = links;
  const { active, finished } = posted;
  const waiting = useWaiting({ action: "postQuest" });
  const lists = [active, finished];
  const activePosts = active.status === "ready" ? active.data.posts : [];
  const finishedPosts = finished.status === "ready" ? finished.data.posts : [];
  const hasPosts = activePosts.length + finishedPosts.length > 0;
  const isLoading = active.status === "loading" || (finished.status === "loading" && !hasPosts);
  const isEmpty = !hasPosts && waiting.length === 0 && lists.every((one) => one.status === "ready");

  return (
    <View style={styles.side}>
      <WaitingPosts waiting={waiting} now={now} {...links} />
      {lists.some(({ status }) => status === "failed" || status === "gone") && (
        <LoadProblem what="your quests" />
      )}
      {isLoading && (
        <Skeleton label="Loading your quests">
          <Bone height={132} radius={20} />
          <Bone height={132} radius={20} />
        </Skeleton>
      )}
      {isEmpty && (
        <Empty
          title="You haven’t posted a quest yet."
          about="Post one and neighbors nearby can offer to help."
          action={{ label: "Post a quest", onPress: onPostQuest }}
        />
      )}
      {active.status === "ready" && (
        <Pages page={active.data} show="active">
          {(posts) =>
            posts.map((post) => (
              <PostCard
                key={post.questId}
                post={post}
                now={now}
                onOpen={onOpenPost}
                onPickTime={onPickTime}
              />
            ))
          }
        </Pages>
      )}
      <RegularJobs />
      {finished.status === "ready" && finishedPosts.length > 0 && (
        <>
          <Text weight="heavy" color="muted" accessibilityRole="header" style={styles.done}>
            Done
          </Text>
          <Pages page={finished.data} show="finished">
            {(posts) => (
              <DonePosts posts={posts} now={now} onOpen={onOpenPost} onPostAgain={onPostAgain} />
            )}
          </Pages>
        </>
      )}
      {hasPosts && (
        <Text kind="small" color="muted" style={styles.foot}>
          You pay when you confirm the work is done.
        </Text>
      )}
    </View>
  );
}

interface WaitingProps extends Pick<PostedLinks, "onChangeWaiting" | "onVerifyId"> {
  /** Oldest first. */
  waiting: readonly Waiting[];
  now: Date;
}

/** The posts still on this phone, newest first, and the sheet for one of them. */
function WaitingPosts({ waiting, now, onChangeWaiting, onVerifyId }: WaitingProps) {
  const outbox = useOutbox();
  const showToast = useToast();
  const [sheet, setSheet] = useState<{ id: number; isDeleting: boolean } | null>(null);
  // It closes by itself once the post went through.
  const open = waiting.find(({ id, state }) => id === sheet?.id && state.at !== "sent");

  const close = () => {
    setSheet(null);
  };
  const change = (id: number) => {
    close();
    onChangeWaiting(id);
  };
  const retry = async (id: number) => {
    const problem = problems[await outbox.retry(id)];
    if (problem) showToast(problem, "heads up");
  };
  const remove = async (id: number) => {
    close();
    const problem = problems[await outbox.remove(id)];
    if (problem) showToast(problem, "heads up");
    else showToast("Deleted");
  };

  return (
    <>
      {waiting.toReversed().map((one) => (
        <WaitingCard
          key={one.id}
          waiting={one}
          now={now}
          onOpen={() => {
            setSheet({ id: one.id, isDeleting: false });
          }}
          onChange={() => {
            change(one.id);
          }}
          onRetry={() => void retry(one.id)}
          onDelete={() => {
            setSheet({ id: one.id, isDeleting: true });
          }}
          onVerifyId={onVerifyId}
        />
      ))}
      <WaitingSheet
        open={sheet && open ? { waiting: open, isDeleting: sheet.isDeleting } : null}
        now={now}
        onChange={() => {
          if (sheet) change(sheet.id);
        }}
        onAsk={() => {
          if (sheet) setSheet({ ...sheet, isDeleting: true });
        }}
        onDelete={() => {
          if (sheet) void remove(sheet.id);
        }}
        onClose={close}
      />
    </>
  );
}

const styles = StyleSheet.create({
  side: { gap: 14 },
  done: { paddingTop: 4, paddingHorizontal: 2, marginBottom: -4 },
  foot: { marginTop: 4, marginHorizontal: 2 },
});
