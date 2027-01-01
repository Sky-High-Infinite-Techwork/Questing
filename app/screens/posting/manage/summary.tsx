import { isJobType } from "@questing/shared/job-types";
import { StyleSheet, View } from "react-native";

import { Text } from "../../../theme/text";
import { useTheme } from "../../../theme/theme";
import { JobPicture } from "../../../ui/job-picture";
import { dayWords } from "../../../ui/job-words";
import type { MyPost } from "./places";
import { payOf } from "./terms";

/** Which quest this is: its title, day and pay. */
export function Summary({ post, now }: { post: MyPost; now: Date }) {
  const { card } = useTheme();
  const { title, jobType, startsAt } = post.quest;
  return (
    <View accessible style={[card, styles.card]}>
      {isJobType(jobType) && <JobPicture jobType={jobType} width={48} height={48} radius={14} />}
      <View style={styles.words}>
        <Text kind="heading">{title}</Text>
        <Text kind="small" color="muted">
          {`${dayWords(startsAt, now)} · your place · ${payOf(post)}`}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: "row", alignItems: "center", gap: 12, padding: 14 },
  words: { flex: 1, gap: 2 },
});
