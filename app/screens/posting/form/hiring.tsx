// First-step hiring choices. Hidden claim preferences stay in the account draft.
import { claimRanges } from "@questing/shared/posting-limits";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { Text } from "../../../theme/text";
import { SwitchRow } from "../options/rows";
import type { Draft } from "./draft";
import { choice } from "./job-fields";

const row = { flexDirection: "row", flexWrap: "wrap", gap: 8 } as const;

export function Hiring({
  draft,
  onChange,
}: {
  draft: Draft;
  onChange: (patch: Partial<Draft>) => void;
}) {
  const [expanded, setExpanded] = useState(false);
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
            {mode} · One time · Everyone nearby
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
        </>
      )}
    </>
  );
}
