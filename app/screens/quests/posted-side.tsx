// The Posted side of Quests. The posts themselves come next.
import { StyleSheet, View } from "react-native";

import { Text } from "../../theme/text";
import { Bone, Skeleton } from "../../ui/skeleton";
import { Empty, LoadProblem } from "../../ui/states";
import { RegularJobs } from "./later-parts";
import type { Posted } from "./use-posted";

export interface PostedLinks {
  onPostQuest: () => void;
}

interface Props extends PostedLinks {
  posted: Posted;
}

export function PostedSide({ posted, onPostQuest }: Props) {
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
      <RegularJobs />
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
  foot: { marginTop: 4, marginHorizontal: 2 },
});
