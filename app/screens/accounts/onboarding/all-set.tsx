// The end of signing up: what is done, and what can still be added.
import { ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Text } from "../../../theme/text";
import { useTheme } from "../../../theme/theme";
import type { HomeArea } from "../signup/home-area-step";
import { Icon } from "../signup/icons";
import { MainButton } from "../signup/main-button";
import { Picture } from "./pictures";
import type { Goals } from "./work-step";

interface Props {
  area: HomeArea;
  goals: Goals;
  isIdVerified: boolean;
  contactName: string | null;
  onStart: () => void;
}

function describe({ findsWork, jobTypes }: Goals): string {
  if (!findsWork) return "Posting quests";
  return jobTypes.length === 1 ? "1 kind of work" : `${String(jobTypes.length)} kinds of work`;
}

export function AllSet({ area, goals, isIdVerified, contactName, onStart }: Props) {
  const { colors } = useTheme();
  const { top, bottom } = useSafeAreaInsets();
  const done = <Icon name="check" color={colors.good} size={18} />;
  const lines = [
    isIdVerified
      ? { words: "ID verified", picture: done }
      : {
          words: "Verify your ID before your first apply or post",
          picture: <Picture name="clock" color={colors.help} size={18} />,
        },
    { words: `${area.town}, WY · ${String(area.travelRadiusMiles)} mi`, picture: done },
    { words: describe(goals), picture: done },
    contactName !== null
      ? { words: `${contactName} · emergency contact`, picture: done }
      : {
          words: "Add an emergency contact in Settings",
          picture: <Picture name="alert" color={colors.help} size={18} />,
          isMissing: true,
        },
  ];

  return (
    <View style={[styles.screen, { backgroundColor: colors.background }]}>
      <ScrollView
        style={styles.screen}
        contentContainerStyle={[styles.body, { paddingTop: top + 56 }]}
      >
        <View
          style={[
            styles.badge,
            { backgroundColor: colors.good, boxShadow: `0 0 0 8px ${colors.goodSoft}` },
          ]}
        >
          <Icon name="check" color={colors.surface} size={32} />
        </View>
        <View style={styles.words}>
          <Text kind="screenTitle" accessibilityRole="header">
            You’re all set
          </Text>
          <Text kind="label" weight="regular" color="muted">
            Your first finished job starts your proven work. You start as New, and a clear score
            shows after 6 to 10 jobs.
          </Text>
        </View>
        <View
          style={[
            styles.card,
            { backgroundColor: colors.surface, boxShadow: colors.cardShadow },
            colors.cardGradient !== undefined && { backgroundImage: colors.cardGradient },
          ]}
        >
          {lines.map(({ words, picture, isMissing }, place) => (
            <View
              key={words}
              style={[styles.line, place > 0 && { borderTopWidth: 1, borderTopColor: colors.line }]}
            >
              {picture}
              <Text weight="bold" color={isMissing ? "help" : "ink"} style={styles.lineWords}>
                {words}
              </Text>
            </View>
          ))}
        </View>
        <View style={[styles.note, { backgroundColor: colors.accentSoft }]}>
          <Picture name="card" color={colors.accentText} size={17} />
          <Text kind="caption" style={styles.lineWords}>
            When you take your first paid job, we’ll ask for your bank details through Stripe so you
            can get paid.
          </Text>
        </View>
      </ScrollView>
      <View style={[styles.foot, { paddingBottom: bottom + 12 }]}>
        <MainButton label="Start exploring" onPress={onStart} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  body: { paddingHorizontal: 24, paddingBottom: 24, gap: 18 },
  badge: {
    width: 68,
    height: 68,
    borderRadius: 34,
    alignItems: "center",
    justifyContent: "center",
  },
  words: { gap: 6 },
  card: { borderRadius: 24, paddingHorizontal: 16, paddingVertical: 2 },
  line: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 13 },
  lineWords: { flex: 1 },
  note: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 16,
  },
  foot: { paddingTop: 10, paddingHorizontal: 24 },
});
