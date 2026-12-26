// Where a new person lives and how far they will go, or the waitlist if Questing is not there yet.
import { useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { TabIcon } from "../../../shell/tab-icons";
import { Text } from "../../../theme/text";
import { useTheme } from "../../../theme/theme";
import type { JoinWaitlist } from "./account-actions";
import { Icon } from "./icons";
import { MainButton, SecondButton } from "./main-button";
import { NEW_STEPS, type Notice, problem, StepFrame } from "./step-frame";

export interface HomeArea {
  town: string;
  travelRadiusMiles: number;
}

interface Props {
  joinWaitlist: JoinWaitlist;
  /** What was picked before, for someone who came back to change it. */
  picked: HomeArea | null;
  onPicked: (area: HomeArea) => void;
}

/** Every town in Lincoln County, Wyoming. */
const TOWNS = [
  "Afton",
  "Alpine",
  "Auburn",
  "Bedford",
  "Cokeville",
  "Diamondville",
  "Etna",
  "Fairview",
  "Freedom",
  "Grover",
  "Kemmerer",
  "La Barge",
  "Opal",
  "Osmond",
  "Smoot",
  "Star Valley Ranch",
  "Thayne",
  "Turnerville",
];

/** What the waitlist keeps as the town. The design does not ask for a real one. */
const ELSEWHERE = "somewhere else";

const NEAREST = 5;
const FARTHEST = 60;
const MILES_APART = 5;

const step = { at: 3, of: NEW_STEPS };

/** There is no way back from here: the code is used, and the person is signed in. */
export function HomeAreaStep({ joinWaitlist, picked, onPicked }: Props) {
  const { colors } = useTheme();
  const [town, setTown] = useState(picked?.town ?? null);
  const [miles, setMiles] = useState(picked?.travelRadiusMiles ?? 25);
  const [isElsewhere, setIsElsewhere] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  if (isElsewhere) {
    return (
      <NotThereYet
        joinWaitlist={joinWaitlist}
        onBack={() => {
          setIsElsewhere(false);
        }}
      />
    );
  }

  return (
    <StepFrame
      {...step}
      title="Where do you live?"
      about="Questing is open in Lincoln County, Wyoming. Pick your town so we can show quests nearby."
      notice={notice}
      button={{
        label: "Continue",
        isReady: town !== null,
        onPress: () => {
          if (town === null) setNotice({ words: "Pick the town you live in", isProblem: true });
          else onPicked({ town, travelRadiusMiles: miles });
        },
      }}
    >
      <View accessibilityRole="radiogroup" accessibilityLabel="Your town" style={styles.towns}>
        {TOWNS.map((name) => {
          const isPicked = name === town;
          return (
            <Pressable
              key={name}
              accessibilityRole="radio"
              accessibilityState={{ checked: isPicked }}
              onPress={() => {
                setTown(name);
                setNotice(null);
              }}
              style={[
                styles.town,
                {
                  backgroundColor: isPicked ? colors.accentSoft : colors.surface,
                  borderColor: isPicked ? colors.accent : colors.line,
                },
              ]}
            >
              <Text weight="bold" color={isPicked ? "accentText" : "ink"}>
                {name}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          setTown(null);
          setNotice(null);
          setIsElsewhere(true);
        }}
        style={styles.elsewhere}
      >
        <Text weight="bold" color="accentText">
          I live somewhere else
        </Text>
      </Pressable>
      <Distance miles={miles} onChange={setMiles} />
    </StepFrame>
  );
}

function Distance({ miles, onChange }: { miles: number; onChange: (miles: number) => void }) {
  const { colors } = useTheme();

  function changeBy(change: number) {
    const isPossible = miles + change >= NEAREST && miles + change <= FARTHEST;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${String(MILES_APART)} miles ${change < 0 ? "less" : "more"}`}
        disabled={!isPossible}
        onPress={() => {
          onChange(miles + change);
        }}
        style={[
          styles.change,
          {
            backgroundColor: colors.surfaceSoft,
            borderColor: colors.line,
            opacity: isPossible ? 1 : 0.4,
          },
        ]}
      >
        <Icon name={change < 0 ? "minus" : "plus"} color={colors.ink} size={18} />
      </Pressable>
    );
  }

  return (
    <View style={[styles.distance, { backgroundColor: colors.surface, borderColor: colors.line }]}>
      <View style={styles.row}>
        <Text kind="label" weight="heavy" style={styles.question}>
          How far will you go?
        </Text>
        <Text kind="small" color="muted">
          for work
        </Text>
      </View>
      <View style={styles.row}>
        {changeBy(-MILES_APART)}
        <Text
          kind="screenTitle"
          accessibilityLabel={`${String(miles)} miles`}
          accessibilityLiveRegion="polite"
        >
          {miles} mi
        </Text>
        {changeBy(MILES_APART)}
      </View>
    </View>
  );
}

function NotThereYet({ joinWaitlist, onBack }: { joinWaitlist: JoinWaitlist; onBack: () => void }) {
  const { colors } = useTheme();
  const [progress, setProgress] = useState<"not joined" | "sending" | "joined">("not joined");
  const [notice, setNotice] = useState<Notice | null>(null);
  // State changes a moment after a tap. This stops a fast second tap from sending twice.
  const isSending = useRef(false);

  async function join() {
    if (isSending.current) return;
    isSending.current = true;
    setNotice(null);
    setProgress("sending");
    const answer = await joinWaitlist({ town: ELSEWHERE });
    isSending.current = false;
    setProgress(answer.ok ? "joined" : "not joined");
    if (!answer.ok) setNotice(problem(answer));
  }

  return (
    <StepFrame
      {...step}
      picture={
        <View style={[styles.pin, { backgroundColor: colors.accentSoft }]}>
          <TabIcon name="Map" color={colors.accentText} />
        </View>
      }
      title="We’re not there yet"
      about="Questing is only open in Lincoln County, Wyoming for now. Join the list and we’ll text you the day it opens near you."
      notice={notice}
      onBack={onBack}
    >
      {progress === "joined" ? (
        <View style={[styles.joined, { backgroundColor: colors.goodSoft }]}>
          <Icon name="check" color={colors.good} size={18} />
          <Text weight="bold" accessibilityLiveRegion="polite" style={styles.joinedWords}>
            You’re on the list. We’ll text you the day it opens.
          </Text>
        </View>
      ) : (
        <MainButton
          label={progress === "sending" ? "Sending…" : "Join the waitlist"}
          isBusy={progress === "sending"}
          onPress={() => void join()}
        />
      )}
      <SecondButton label="I live in Lincoln County" onPress={onBack} />
    </StepFrame>
  );
}

const styles = StyleSheet.create({
  towns: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  town: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 22,
    borderWidth: 1,
    justifyContent: "center",
  },
  elsewhere: { alignSelf: "flex-start", minHeight: 44, justifyContent: "center" },
  distance: {
    gap: 10,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 18,
    borderWidth: 1,
  },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  question: { flexShrink: 1 },
  change: {
    width: 44,
    height: 44,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  pin: {
    width: 64,
    height: 64,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  joined: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 16,
  },
  joinedWords: { flexShrink: 1 },
});
