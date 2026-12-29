// The Posted side of Quests: the live posts, then the finished ones.
import { StyleSheet, View } from "react-native";

import { Text } from "../../theme/text";
import { Bone, Skeleton } from "../../ui/skeleton";
import { Empty, LoadProblem } from "../../ui/states";
import { DonePosts } from "./done-posts";
import { RegularJobs } from "./later-parts";
import { Pages } from "./pages";
import { PostCard } from "./post-card";
import type { Posted } from "./use-posted";

export interface PostedLinks {
  onPostQuest: () => void;
  onOpenPost: (questId: string) => void;
  /** Opens the post on its day and time, because that day has passed. */
  onPickTime: (questId: string) => void;
}

interface Props extends PostedLinks {
  posted: Posted;
  now: Date;
}

export function PostedSide({ posted, now, onPostQuest, onOpenPost, onPickTime }: Props) {
  const { active, finished } = posted;
  const lists = [active, finished];
  const activePosts = active.status === "ready" ? active.data.posts : [];
  const finishedPosts = finished.status === "ready" ? finished.data.posts : [];
  const hasPosts = activePosts.length + finishedPosts.length > 0;
  const isLoading = active.status === "loading" || (finished.status === "loading" && !hasPosts);
  const isEmpty = !hasPosts && lists.every((one) => one.status === "ready");

  return (
    <View style={styles.side}>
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
            {(posts) => <DonePosts posts={posts} now={now} onOpen={onOpenPost} />}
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

const styles = StyleSheet.create({
  side: { gap: 14 },
  done: { paddingTop: 4, paddingHorizontal: 2, marginBottom: -4 },
  foot: { marginTop: 4, marginHorizontal: 2 },
});
