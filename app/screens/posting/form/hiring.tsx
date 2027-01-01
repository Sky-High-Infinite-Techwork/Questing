// First-step hiring choices. Hidden claim preferences stay in the account draft.
import { repeatRule, type RepeatRule } from "@questing/shared/choices";
import { claimRanges } from "@questing/shared/posting-limits";
import { useState } from "react";
import { Pressable, View } from "react-native";
import Svg, { Path } from "react-native-svg";

import { useNow } from "../../../look/use-view";
import { Text } from "../../../theme/text";
import { useTheme } from "../../../theme/theme";
import { Sheet } from "../../../ui/sheet";
import { SwitchRow } from "../options/rows";
import type { Draft } from "./draft";
import { jobDays } from "./job-days";
import { choice } from "./choice";
import { lockWords, type PostedQuest, useLockedChoice } from "./locks";
import {
  audienceLabels,
  headStartLabels,
  headStarts,
  postingFeatures,
  postingPeople,
  maxRegulars,
  responseHours,
  responseLabels,
  repeatLabels,
} from "./reach";
import { dateLabel } from "./when-place";

const row = { flexDirection: "row", flexWrap: "wrap", gap: 8 } as const;

export function Hiring({
  draft,
  onChange,
  posted,
}: {
  draft: Draft;
  onChange: (patch: Partial<Draft>) => void;
  posted: PostedQuest | null;
}) {
  const lockedChoice = useLockedChoice({ draft, onChange, posted });
  const [expanded, setExpanded] = useState(false);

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
            {lockedChoice("Workers apply", !first, { hiringMode: "apply" })}
            {lockedChoice("First come, first served", first, { hiringMode: "first_come" })}
          </View>
          {first && (
            <>
              <Text kind="small">
                {posted?.first.hiringMode === "first_come"
                  ? lockWords.firstCome
                  : "This can’t be changed after you post. You can cancel the job."}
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
          <Reach draft={draft} onChange={onChange} />
        </>
      )}
    </>
  );
}

const weekday = new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "UTC" });

function RepeatSummary({ day, rule }: { day: string; rule: RepeatRule }) {
  const { colors } = useTheme();
  const { today, tomorrow } = jobDays(useNow(false));
  const date = new Date(day);
  const relative = day === today ? "today" : day === tomorrow ? "tomorrow" : null;
  // Monthly visits aren't tied to a weekday. A calendar pick already names its weekday.
  const when = rule === "monthly" || !relative ? "the same day" : weekday.format(date) + "s";
  const start = relative ?? dateLabel.format(date);
  return (
    <View style={{ flexDirection: "row", gap: 6 }}>
      <Svg width={13} height={13} viewBox="0 0 24 24" accessible={false}>
        <Path
          d="M4 11V10Q4 6 8 6H20M17 3L20 6L17 9M20 13V14Q20 18 16 18H4M7 15L4 18L7 21"
          fill="none"
          stroke={colors.muted}
          strokeWidth={2.5}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </Svg>
      <Text kind="small" color="muted" style={{ flex: 1 }} accessibilityLiveRegion="polite">
        {`${repeatLabels[rule]} on ${when}, starting ${start}. Skip a visit or end it anytime.`}
      </Text>
    </View>
  );
}

function Reach({ draft, onChange }: { draft: Draft; onChange: (patch: Partial<Draft>) => void }) {
  const { favorites, regulars } = postingFeatures();
  const { audience, repeats } = draft;
  const people = postingPeople();
  const [confirmOnce, setConfirmOnce] = useState(false);
  const [order, setOrder] = useState<string[] | null>(null);
  const group = { kind: "favorites_first", workerId: null, headStartHours: 24 } as const;

  if (confirmOnce)
    return (
      <Sheet
        isOpen
        title="One time"
        onClose={() => {
          setConfirmOnce(false);
        }}
      >
        <Text>
          {favorites
            ? "Switch to Favorites first for this one-time job? After 1 day, everyone nearby can see it."
            : "Choose who gets it before changing to One time."}
        </Text>
        <View style={row}>
          {favorites &&
            choice("Switch to Favorites first", false, () => {
              onChange({ audience: group, repeats: null });
              setConfirmOnce(false);
            })}
          {choice("Cancel", false, () => {
            setConfirmOnce(false);
          })}
        </View>
      </Sheet>
    );

  if (order)
    return (
      <Sheet
        isOpen
        title="Make them your regular"
        onClose={() => {
          setOrder(null);
        }}
      >
        <Text weight="bold">Tap in order, primary first, then backups.</Text>
        <View style={row}>
          {people.map((worker) => {
            const index = order.indexOf(worker.id);
            const role = index === 0 ? " · Primary" : index > 0 ? " · Backup " + String(index) : "";
            if (index < 0 && order.length >= maxRegulars) return null;
            return choice(worker.name + role, index >= 0, () => {
              setOrder(
                index < 0 ? [...order, worker.id] : order.filter((value) => value !== worker.id),
              );
            });
          })}
        </View>
        <View style={row}>
          {order.length > 0 &&
            choice("Save regulars", false, () => {
              onChange({
                audience: {
                  kind: "regulars",
                  workerIds: order,
                  responseHours: audience.kind === "regulars" ? audience.responseHours : 24,
                },
                repeats: repeats ?? "weekly",
              });
              setOrder(null);
            })}
          {choice("Cancel", false, () => {
            setOrder(null);
          })}
        </View>
      </Sheet>
    );

  return (
    <>
      {regulars && (
        <>
          <Text weight="bold">Repeats</Text>
          <View style={row}>
            {choice("One time", repeats === null, () => {
              if (audience.kind === "regulars") setConfirmOnce(true);
              else onChange({ repeats: null });
            })}
            {repeatRule.options.map((rule) =>
              choice(repeatLabels[rule], repeats === rule, () => {
                onChange({ repeats: rule });
              }),
            )}
          </View>
          {repeats && <RepeatSummary day={draft.day} rule={repeats} />}
        </>
      )}
      {(favorites || (regulars && people.length > 0)) && (
        <>
          <Text weight="bold">Who gets it</Text>
          <View style={row}>
            {choice(audienceLabels.everyone, audience.kind === "everyone", () => {
              onChange({ audience: { kind: "everyone" } });
            })}
            {favorites &&
              choice(audienceLabels.favorites_first, audience.kind === "favorites_first", () => {
                if (audience.kind !== "favorites_first") onChange({ audience: group });
              })}
            {regulars &&
              people.length > 0 &&
              choice(audienceLabels.regulars, audience.kind === "regulars", () => {
                setOrder(audience.kind === "regulars" ? audience.workerIds : []);
              })}
          </View>
          {audience.kind === "regulars" && (
            <>
              <Text>
                {audience.workerIds
                  .map((value) => people.find((worker) => worker.id === value)?.name)
                  .join(" → ")}
              </Text>
              <Text weight="bold">Time to answer</Text>
              <View style={row}>
                {responseHours.map((hours) =>
                  choice(responseLabels[hours], audience.responseHours === hours, () => {
                    onChange({ audience: { ...audience, responseHours: hours } });
                  }),
                )}
              </View>
            </>
          )}
          {audience.kind === "favorites_first" && (
            <>
              {people.length > 0 && (
                <View style={row}>
                  {choice("All favorites", audience.workerId === null, () => {
                    onChange({ audience: { ...audience, workerId: null } });
                  })}
                  {people.map((worker) =>
                    choice(worker.name, audience.workerId === worker.id, () => {
                      onChange({ audience: { ...audience, workerId: worker.id } });
                    }),
                  )}
                </View>
              )}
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
  );
}
