// Step 2 of a post, "Proof and offers". The form holds the answers and puts this in its own scroll
// view, between its progress line and its button.
import type { MaterialsPlan } from "@questing/shared/choices";
import { alwaysNeedsBackgroundCheck } from "@questing/shared/job-types";
import { StyleSheet, View } from "react-native";

import { useFeature } from "../../../flags/use-feature";
import { Text } from "../../../theme/text";
import { useTheme } from "../../../theme/theme";
import { useToast } from "../../../ui/toast";
import { Icon } from "./icons";
import { canCounter, type Job, needsCheck, type Options, toolsFor } from "./options";
import { CheckRow, ChoiceRow, SwitchRow } from "./rows";
import { ToolsCard } from "./tools-card";

const materialsPlans: { plan: MaterialsPlan; label: string; about: string }[] = [
  { plan: "none", label: "No materials needed", about: "Labor only." },
  {
    plan: "poster_supplies",
    label: "I supply the materials",
    about: "Have them on site before the job starts.",
  },
  {
    plan: "worker_buys",
    label: "Worker buys · I pay back",
    about: "Workers send receipts, and you pay them back with the job.",
  },
];

interface Props {
  options: Options;
  onChange: (change: Partial<Options>) => void;
  job: Job;
  /** The post being edited already asked for a video, so it can keep asking. */
  alreadyAsksForVideo?: boolean;
  /** Someone's offer is waiting, so whether a background check is needed can't change. */
  hasOffers?: boolean;
}

export function OptionsStep({
  options,
  onChange,
  job,
  alreadyAsksForVideo = false,
  hasOffers = false,
}: Props) {
  const { card, colors } = useTheme();
  const toast = useToast();
  const isVideoReady = useFeature("video");
  const { proof, materials } = options;
  const alwaysChecked = alwaysNeedsBackgroundCheck(job.jobType);
  // A video that was asked for always shows, so the person can take it off.
  const hasVideo = isVideoReady || alreadyAsksForVideo || proof.video;

  function changeCheck() {
    if (hasOffers) {
      toast("People have already offered on this. Post a new quest to change that.", "heads up");
    } else if (alwaysChecked) {
      toast("Childcare always needs a background check.", "heads up");
    } else {
      onChange({ needsCheck: !options.needsCheck });
    }
  }

  return (
    <View style={styles.step}>
      <View style={styles.title}>
        <Text kind="screenTitle" accessibilityRole="header">
          Proof and offers
        </Text>
        <Text kind="intro" color="muted">
          Say how you’ll know it’s done right.
        </Text>
      </View>

      <View style={[card, styles.rows]}>
        <CheckRow
          label="Before + after photos"
          isOn={proof.photos}
          isFirst
          isRecommended
          onPress={() => {
            onChange({ proof: { ...proof, photos: !proof.photos } });
          }}
        />
        {hasVideo && (
          <CheckRow
            label="Short video walkthrough"
            isOn={proof.video}
            onPress={() => {
              onChange({ proof: { ...proof, video: !proof.video } });
            }}
          />
        )}
        <CheckRow
          label="Written note when done"
          isOn={proof.note}
          onPress={() => {
            onChange({ proof: { ...proof, note: !proof.note } });
          }}
        />
      </View>

      <View style={[card, styles.rows]}>
        {canCounter(job) && (
          <SwitchRow
            label="Allow counter-offers"
            about="Workers can suggest a different price."
            isOn={options.counterOffersAllowed}
            isFirst
            onPress={() => {
              onChange({ counterOffersAllowed: !options.counterOffersAllowed });
            }}
          />
        )}
        <SwitchRow
          label="Inside a home, or caring for a person"
          about={
            alwaysChecked
              ? "Workers need a background check for this. Childcare always does."
              : "Workers need a background check for this."
          }
          isOn={needsCheck(options, job)}
          isFirst={!canCounter(job)}
          isLocked={hasOffers || alwaysChecked}
          onPress={changeCheck}
        />
      </View>

      <View style={[card, styles.titled]}>
        <Text weight="heavy" color="muted" accessibilityRole="header">
          Materials · who buys them?
        </Text>
        <View accessibilityRole="radiogroup" accessibilityLabel="Who buys materials">
          {materialsPlans.map(({ plan, label, about }, index) => (
            <ChoiceRow
              key={plan}
              label={label}
              about={about}
              isPicked={plan === materials}
              isFirst={index === 0}
              onPress={() => {
                onChange({ materials: plan });
              }}
            />
          ))}
        </View>
        {materials !== "none" && (
          <SwitchRow
            label="Workers can bring their own"
            about="They set a price with a photo. You approve, haggle or say no."
            isOn={options.workerMaterialsAllowed}
            onPress={() => {
              onChange({ workerMaterialsAllowed: !options.workerMaterialsAllowed });
            }}
          />
        )}
      </View>

      <ToolsCard
        tools={toolsFor(options, job)}
        jobType={job.jobType}
        onChange={(tools) => {
          onChange({ tools });
        }}
      />

      <View style={[styles.note, { backgroundColor: colors.accentSoft }]}>
        <View style={[styles.noteIcon, { backgroundColor: colors.surface }]}>
          <Icon name="alert" color={colors.accentText} size={16} />
        </View>
        <Text kind="small" style={styles.noteWords}>
          You’ll see each worker’s public score, ID badge and proven work before you pick someone.
        </Text>
      </View>

      <View style={[card, styles.rows]}>
        <SwitchRow
          label="Don’t showcase this job"
          about={
            options.dontShowcase
              ? "The worker can’t put these photos on their public profile."
              : "The worker can show the proof photos on their profile, blurred and with the town only."
          }
          isOn={options.dontShowcase}
          isFirst
          onPress={() => {
            onChange({ dontShowcase: !options.dontShowcase });
          }}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  step: { gap: 12 },
  title: { gap: 3 },
  rows: { paddingVertical: 4, paddingHorizontal: 16 },
  titled: { paddingTop: 14, paddingHorizontal: 16, paddingBottom: 4, gap: 4 },
  note: {
    flexDirection: "row",
    gap: 12,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 18,
  },
  noteIcon: {
    width: 32,
    height: 32,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  noteWords: { flex: 1 },
});
