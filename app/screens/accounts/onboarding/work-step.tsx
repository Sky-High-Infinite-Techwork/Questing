// What a new person came for: finding work, posting quests, or both.
import { type ReactNode, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { type JobType, jobTypes as workTypes } from "@questing/shared/job-types";

import { Text } from "../../../theme/text";
import { useTheme } from "../../../theme/theme";
import { Icon } from "../../../ui/icon";
import { NEW_STEPS, type Notice, StepFrame } from "../signup/step-frame";
import { CheckBox } from "./check-box";
import { Picture, type PictureName } from "./pictures";

export interface Goals {
  findsWork: boolean;
  postsQuests: boolean;
  jobTypes: JobType[];
}

interface Props {
  goals: Goals;
  onChange: (change: Partial<Goals>) => void;
  onBack: () => void;
  onNext: () => void;
}

const pictures: Record<JobType, PictureName> = {
  Landscaping: "leaf",
  "Yard cleanup": "leaf",
  "Snow removal": "snow",
  Moving: "toolbox",
  "General labor": "tools",
  Handyman: "tools",
  Fencing: "fence",
  Painting: "paint",
  Cleaning: "house",
  Firewood: "wood",
  "Farm and ranch": "hay",
  "Pet care": "paw",
  "Tech help": "phone",
  Errands: "cart",
  Childcare: "heart",
};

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
            <Text kind="button" accessibilityRole="header" style={styles.questionWords}>
              What kind of work?
            </Text>
            <Text kind="small" weight="bold" color="muted">
              {jobTypes.length > 0 ? `${String(jobTypes.length)} picked` : "Pick a few"}
            </Text>
          </View>
          <View style={styles.jobTypes}>
            {workTypes.map((name) => {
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
                  {/* The check takes the picture's place, so picks show without color and nothing moves. */}
                  {isPicked ? (
                    <Icon name="check" color={colors.accentText} size={15} />
                  ) : (
                    <Picture name={pictures[name]} color={colors.ink} size={15} />
                  )}
                  <Text weight="bold" color={isPicked ? "accentText" : "ink"}>
                    {name}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <Text kind="small" color="muted">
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
        <Text kind="small" color="muted">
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
  // Wraps, so the count moves under the question when larger text needs the room.
  question: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "baseline",
    justifyContent: "space-between",
    columnGap: 8,
    rowGap: 2,
    paddingTop: 4,
  },
  questionWords: { flexShrink: 1 },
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
