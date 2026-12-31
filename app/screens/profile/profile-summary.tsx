// Profile identity and About, shared by the owner and an authorized visitor.
import { StyleSheet, View } from "react-native";

import { Text } from "../../theme/text";
import { useTheme } from "../../theme/theme";
import { useAnnounce } from "../../ui/announce";
import { Button } from "../../ui/button";
import { SkeletonRows } from "../../ui/skeleton";
import { Empty, LoadProblem } from "../../ui/states";
import { StatusLine } from "../../ui/status-line";
import { words } from "../../ui/words";

interface PublicDetails {
  name: string;
  initials: string;
  headline?: string;
  town?: string;
  about?: string;
}

type Summary =
  | { state: "loading" | "offline" | "unavailable" }
  | { state: "failed"; onRetry: () => void }
  | { state: "owner"; details: PublicDetails; onEdit: () => void }
  | { state: "visitor"; details: PublicDetails };

// Never keep the previous person's details while access is being checked.
export function ProfileSummary(props: Summary) {
  const { card, colors } = useTheme();
  const pending = "Waiting for sign-off";
  useAnnounce(props.state === "unavailable" ? pending : undefined);
  switch (props.state) {
    case "loading":
      return <SkeletonRows label="Loading profile" count={1} />;
    case "offline":
      return <StatusLine status="noSignal" own={words.needsSignal} />;
    case "failed":
      return <LoadProblem what="this profile" onRetry={props.onRetry} />;
    case "unavailable":
      return (
        <View accessibilityLiveRegion="polite">
          <Empty title={pending} />
        </View>
      );
    case "owner":
    case "visitor":
      break;
    default:
      return null;
  }

  const { name, initials, headline, town, about } = props.details;
  return (
    <View style={styles.stack}>
      <View style={[card, styles.identity]}>
        <View style={[styles.initials, { backgroundColor: colors.accentSoft }]}>
          <Text
            accessible={false}
            accessibilityElementsHidden
            importantForAccessibility="no"
            kind="title"
            color="accentText"
          >
            {initials}
          </Text>
        </View>
        <View style={styles.description}>
          <Text accessibilityRole="header" kind="title">
            {name}
          </Text>
          {headline ? <Text kind="intro">{headline}</Text> : null}
          {town ? <Text color="muted">{town}</Text> : null}
        </View>
      </View>
      <View
        accessible
        accessibilityLabel="Public score, New"
        style={[card, styles.row, styles.score]}
      >
        <Text kind="label">Public score</Text>
        <Text kind="heading" color="accentText">
          New
        </Text>
      </View>
      {about || props.state === "owner" ? (
        <View style={[card, styles.about]}>
          <View style={styles.row}>
            <Text accessibilityRole="header" kind="heading">
              About
            </Text>
            {props.state === "owner" ? (
              <Button kind="plain" size="small" label="Edit" onPress={props.onEdit} />
            ) : null}
          </View>
          {about ? <Text>{about}</Text> : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 16 },
  score: { padding: 16 },
  identity: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 14, padding: 16 },
  initials: {
    borderRadius: 40,
    minWidth: 64,
    minHeight: 64,
    padding: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  description: { flexBasis: 150, flexGrow: 1, flexShrink: 1, gap: 4 },
  row: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  about: { padding: 16, gap: 12 },
});
