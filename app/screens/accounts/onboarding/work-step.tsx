// What a new person came for: finding work, posting quests, or both.
import { type ReactNode, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { Text } from "../../../theme/text";
import { useTheme } from "../../../theme/theme";
import { Icon } from "../signup/icons";
import { NEW_STEPS, type Notice, StepFrame } from "../signup/step-frame";
import { CheckBox } from "./check-box";
import { Picture, type PictureName } from "./pictures";

export interface Goals {
  findsWork: boolean;
  postsQuests: boolean;
  jobTypes: string[];
}

interface Props {
  goals: Goals;
  onChange: (change: Partial<Goals>) => void;
  onBack: () => void;
  onNext: () => void;
}

const JOB_TYPES: { name: string; picture: PictureName }[] = [
  { name: "Landscaping", picture: "leaf" },
  { name: "Yard cleanup", picture: "leaf" },
  { name: "Snow removal", picture: "snow" },
  { name: "Moving", picture: "toolbox" },
  { name: "General labor", picture: "tools" },
  { name: "Handyman", picture: "tools" },
  { name: "Fencing", picture: "fence" },
  { name: "Painting", picture: "paint" },
  { name: "Cleaning", picture: "house" },
  { name: "Firewood", picture: "wood" },
  { name: "Farm and ranch", picture: "hay" },
  { name: "Pet care", picture: "paw" },
  { name: "Tech help", picture: "phone" },
  { name: "Errands", picture: "cart" },
  { name: "Childcare", picture: "heart" },
];

function missingFrom({ findsWork, postsQuests, jobTypes }: Goals): string | null {
  if (!findsWork && !postsQuests) return "Pick at least one";
  if (findsWork && jobTypes.length === 0) return "Pick a few kinds of work";
  return null;
}

export function WorkStep({ goals, onChange, onBack, onNext }: Props) {
  const { colors } = useTheme();
  const [notice, setNotice] = useState<Notice | null>(null);
  const { findsWork, postsQuests, jobTypes } = goals;
  const missing = missingFrom(goals);

  function change(next: Partial<Goals>) {
    setNotice(null);
    onChange(next);
  }

  return (
    <StepFrame
      at={4}
      of={NEW_STEPS}
      title="What brings you here?"
      about="Pick one or both. You can switch any time."
      notice={notice}
      onBack={onBack}
      gap={14}
      button={{
        label: "Continue",
        isReady: missing === null,
        onPress: () => {
          if (missing === null) onNext();
          else setNotice({ words: missing, isProblem: true });
        },
      }}
    >
      <View style={styles.goals}>
        <GoalCard
          title="Find work"
          about="Paid jobs and help requests"
          picture={<Picture name="tools" color={colors.accentText} size={22} />}
          isPicked={findsWork}
          onPress={() => {
            change({ findsWork: !findsWork });
          }}
        />
        <GoalCard
          title="Post quests"
          about="Get help from neighbors"
          picture={<Icon name="plus" color={colors.accentText} size={22} />}
          isPicked={postsQuests}
          onPress={() => {
            change({ postsQuests: !postsQuests });
          }}
        />
      </View>
      {findsWork && (
        <>
          <View style={styles.question}>
            <Text kind="button" accessibilityRole="header">
              What kind of work?
            </Text>
            <Text kind="small" weight="bold" color="muted">
              {jobTypes.length > 0 ? `${String(jobTypes.length)} picked` : "Pick a few"}
            </Text>
          </View>
          <View style={styles.jobTypes}>
            {JOB_TYPES.map(({ name, picture }) => {
              const isPicked = jobTypes.includes(name);
              return (
                <Pressable
                  key={name}
                  accessibilityRole="checkbox"
                  accessibilityLabel={name}
                  accessibilityState={{ checked: isPicked }}
                  onPress={() => {
                    change({
                      jobTypes: isPicked
                        ? jobTypes.filter((other) => other !== name)
                        : [...jobTypes, name],
                    });
                  }}
                  style={[
                    styles.jobType,
                    {
                      backgroundColor: isPicked ? colors.accentSoft : colors.surface,
                      borderColor: isPicked ? colors.accent : colors.line,
                    },
                  ]}
                >
                  <Picture
                    name={picture}
                    color={isPicked ? colors.accentText : colors.ink}
                    size={15}
                  />
                  <Text weight="bold" color={isPicked ? "accentText" : "ink"}>
                    {name}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <Text kind="caption" color="muted">
            We show these first. You can still see every quest on the map.
          </Text>
        </>
      )}
    </StepFrame>
  );
}

interface GoalCardProps {
  title: string;
  about: string;
  picture: ReactNode;
  isPicked: boolean;
  onPress: () => void;
}

function GoalCard({ title, about, picture, isPicked, onPress }: GoalCardProps) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={title}
      accessibilityHint={about}
      accessibilityState={{ checked: isPicked }}
      onPress={onPress}
      style={[
        styles.goal,
        {
          backgroundColor: isPicked ? colors.accentSoft : colors.surface,
          borderColor: isPicked ? colors.accent : colors.line,
        },
      ]}
    >
      <View style={styles.goalTop}>
        {picture}
        <CheckBox isChecked={isPicked} />
      </View>
      <View style={styles.goalWords}>
        <Text kind="button">{title}</Text>
        <Text kind="caption" color="muted">
          {about}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  goals: { flexDirection: "row", gap: 10 },
  goal: { flex: 1, padding: 14, gap: 10, borderRadius: 18, borderWidth: 1.5 },
  goalTop: { flexDirection: "row", justifyContent: "space-between" },
  goalWords: { gap: 2 },
  question: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: 8,
    paddingTop: 4,
  },
  jobTypes: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  jobType: {
    minHeight: 44,
    paddingLeft: 11,
    paddingRight: 14,
    borderRadius: 22,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
});
