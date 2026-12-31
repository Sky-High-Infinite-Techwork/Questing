// First-step hiring choices. Hidden claim preferences stay in the account draft.
import { repeatRule } from "@questing/shared/choices";
import { claimRanges } from "@questing/shared/posting-limits";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { Text } from "../../../theme/text";
import { SwitchRow } from "../options/rows";
import type { Draft } from "./draft";
import { choice } from "./job-fields";
import {
  audienceLabels,
  headStartLabels,
  headStarts,
  postingFeatures,
  repeatLabels,
} from "./reach";

const row = { flexDirection: "row", flexWrap: "wrap", gap: 8 } as const;

export function Hiring({
  draft,
  onChange,
}: {
  draft: Draft;
  onChange: (patch: Partial<Draft>) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const { favorites, regulars } = postingFeatures();
  const { audience, repeats } = draft;
  const first = draft.hiringMode === "first_come";
  const mode = first ? "First come, first served" : "Workers apply";
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="More options"
        accessibilityState={{ expanded }}
        onPress={() => {
          setExpanded(!expanded);
        }}
        style={{ minHeight: 48, justifyContent: "center", gap: 4 }}
      >
        <Text weight="bold">More options</Text>
        {!expanded && (
          <Text kind="small" color="muted">
            {mode} · {repeats ? repeatLabels[repeats] : "One time"} ·{" "}
            {audienceLabels[audience.kind]}
          </Text>
        )}
      </Pressable>
      {expanded && (
        <>
          <Text weight="bold">How workers get it</Text>
          <View style={row}>
            {choice("Workers apply", !first, () => {
              onChange({ hiringMode: "apply" });
            })}
            {choice("First come, first served", first, () => {
              onChange({ hiringMode: "first_come" });
            })}
          </View>
          {first && (
            <>
              <Text kind="small">
                This can’t be changed after you post. You can cancel the job.
              </Text>
              <SwitchRow
                label="Workers can claim it on the way"
                about={
                  draft.allowClaims
                    ? "First in line within"
                    : "The first worker who gets there gets the job."
                }
                isOn={draft.allowClaims}
                onPress={() => {
                  onChange({ allowClaims: !draft.allowClaims });
                }}
              />
              {draft.allowClaims && (
                <View style={row}>
                  {claimRanges.map((minutes) =>
                    choice(String(minutes) + " min", draft.claimRange === minutes, () => {
                      onChange({ claimRange: minutes });
                    }),
                  )}
                </View>
              )}
            </>
          )}
          {regulars && (
            <>
              <Text weight="bold">Repeats</Text>
              <View style={row}>
                {choice("One time", repeats === null, () => {
                  onChange({ repeats: null });
                })}
                {repeatRule.options.map((rule) =>
                  choice(repeatLabels[rule], repeats === rule, () => {
                    onChange({ repeats: rule });
                  }),
                )}
              </View>
            </>
          )}
          {favorites && (
            <>
              <Text weight="bold">Who gets it</Text>
              <View style={row}>
                {choice(audienceLabels.everyone, audience.kind === "everyone", () => {
                  onChange({ audience: { kind: "everyone" } });
                })}
                {choice(audienceLabels.favorites_first, audience.kind === "favorites_first", () => {
                  if (audience.kind === "everyone")
                    onChange({
                      audience: { kind: "favorites_first", workerId: null, headStartHours: 24 },
                    });
                })}
              </View>
              {audience.kind === "favorites_first" && (
                <>
                  <Text weight="bold">Head start</Text>
                  <View style={row}>
                    {headStarts.map((hours) =>
                      choice(headStartLabels[hours], audience.headStartHours === hours, () => {
                        onChange({ audience: { ...audience, headStartHours: hours } });
                      }),
                    )}
                  </View>
                </>
              )}
            </>
          )}
        </>
      )}
    </>
  );
}
