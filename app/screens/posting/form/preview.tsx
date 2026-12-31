import type { JobType } from "@questing/shared/job-types";
import { View } from "react-native";

import { Text } from "../../../theme/text";
import { useTheme } from "../../../theme/theme";
import { optionsToSend } from "../options/options";
import type { Draft } from "./draft";
import { repeatLabels } from "./reach";
import { dateLabel, timeLabel } from "./when-place";

type Answers = Omit<Draft, "place" | "jobType">;

function labels(draft: Answers, jobType: JobType, business: boolean) {
  const { kind, hiringMode, options } = draft;
  // A business can require counters only where the job permits them.
  const choices = optionsToSend(business ? { ...options, counterOffersAllowed: true } : options, {
    jobType,
    kind,
    hiringMode,
  });
  const { proof, materials } = choices;
  const first = hiringMode === "first_come";
  return [
    draft.repeats && repeatLabels[draft.repeats],
    proof.photos && "Before + after photos",
    proof.video && "Video walkthrough",
    proof.note && "Written note",
    first ? "First come, first served" : "Workers apply · you pick",
    first &&
      (draft.allowClaims
        ? `First in line within ${String(draft.claimRange)} min`
        : "First worker there gets it"),
    choices.counterOffersAllowed && "Counter-offers on",
    choices.needsCheck && "Background check needed",
    materials === "poster_supplies" && "I supply the materials",
    materials === "worker_buys" && "Worker buys · I pay back",
    choices.workerMaterialsAllowed && "Own materials OK",
    ...choices.tools.map(({ name, source }) =>
      source === "worker_brings" ? "Bring " + name : name + " provided",
    ),
  ];
}

export function Preview({
  draft,
  jobType,
  business = false,
}: {
  draft: Answers;
  jobType: JobType;
  business?: boolean;
}) {
  const { card, colors } = useTheme();
  const { title, description, day, start, end } = draft;
  const paid = draft.kind === "paid";
  return (
    <>
      <Text kind="screenTitle" accessibilityRole="header">
        Look good?
      </Text>
      <Text kind="intro" color="muted">
        This is what workers will see.
      </Text>
      <View style={[card, { padding: 16, gap: 10 }]}>
        <Text kind="heading">{title.trim()}</Text>
        <Text kind="small" color="muted">
          {dateLabel.format(new Date(day))} · {timeLabel(start)}–{timeLabel(end)} · {jobType}
        </Text>
        <Text kind="title">
          {paid
            ? draft.payUnit === "hour"
              ? "$" + String(Number(draft.hourPay)) + " per hour"
              : "$" + String(Number(draft.jobPay)) + " per job"
            : "Lend a hand"}
        </Text>
        {!!description.trim() && <Text>{description.trim()}</Text>}
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {labels(draft, jobType, business).map(
            (label) =>
              label && (
                <View
                  key={label}
                  style={{
                    maxWidth: "100%",
                    borderRadius: 16,
                    paddingVertical: 6,
                    paddingHorizontal: 10,
                    backgroundColor: colors.surfaceSoft,
                  }}
                >
                  <Text kind="small" weight="bold">
                    {label}
                  </Text>
                </View>
              ),
          )}
        </View>
      </View>
      {paid ? (
        <View style={[card, { padding: 16, gap: 8 }]}>
          <Text kind="label">You pay when you confirm the work is done</Text>
          <Text kind="small" color="muted">
            Workers pay a fee from their pay: 10% on jobs under $1,000, 7% at $1,000 and up, and 5%
            at $10,000 and up. Posting is free.
          </Text>
        </View>
      ) : (
        <View style={{ backgroundColor: colors.helpSoft, padding: 16, borderRadius: 18 }}>
          <Text>
            Help requests are free and unpaid. You can still rate them after, then add a tip.
          </Text>
        </View>
      )}
    </>
  );
}
