import { jobSuggestions } from "@questing/shared/job-suggestions";
import { jobTypes, type JobType } from "@questing/shared/job-types";
import { isWholeDollarsWithin, payLimits } from "@questing/shared/posting-limits";
import { useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";

import { Text } from "../../../theme/text";
import { useTheme } from "../../../theme/theme";
import { Button } from "../../../ui/button";
import { Field } from "../../../ui/field";
import type { Draft } from "./draft";
import { type PostedQuest, useLockedChoice } from "./locks";

function suggestions(title: string) {
  const words = title
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((word) => word.length > 2);
  return jobTypes
    .map((type) => {
      const keys = jobSuggestions[type].titleWords;
      const score = words.filter((word) =>
        keys.some(
          (key) =>
            key === word || (word.length > 3 && (key.startsWith(word) || word.startsWith(key))),
        ),
      ).length;
      return { type, score };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((item) => item.type);
}

interface Props {
  draft: Draft;
  onChange: (patch: Partial<Draft>) => void;
  /** Set for a quest that is already up, where some answers can't change. */
  posted: PostedQuest | null;
}

const row = { flexDirection: "row", flexWrap: "wrap", gap: 8 } as const;

export function validPay(draft: Draft) {
  if (draft.kind === "help") return true;
  const value = draft.payUnit === "job" ? draft.jobPay : draft.hourPay;
  return /^\d+$/.test(value) && isWholeDollarsWithin(Number(value) * 100, payLimits[draft.payUnit]);
}

function Pay({ draft, onChange, posted }: Props) {
  const lockedChoice = useLockedChoice({ draft, onChange, posted });
  const { payUnit } = draft;
  const job = payUnit === "job";
  const limits = payLimits[payUnit];
  const step = job ? 5 : 1;
  const value = job ? draft.jobPay : draft.hourPay;
  const amount = Number(value);
  const valid = validPay(draft);
  function change(next: string) {
    onChange(job ? { jobPay: next } : { hourPay: next });
  }
  const { colors } = useTheme();
  function adjust(up: boolean) {
    const floor = limits.least / 100;
    const disabled = !valid || (up ? amount >= 2000 : amount <= floor);
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={up ? "Increase pay" : "Decrease pay"}
        disabled={disabled}
        accessibilityState={{ disabled }}
        style={{
          minWidth: 48,
          minHeight: 48,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: colors.surfaceSoft,
          borderRadius: 16,
        }}
        onPress={() => {
          change(String(up ? Math.min(2000, amount + step) : Math.max(floor, amount - step)));
        }}
      >
        <Text kind="heading" color={disabled ? "muted" : "ink"}>
          {up ? "+" : "−"}
        </Text>
      </Pressable>
    );
  }
  return (
    <>
      <Text weight="bold">Pay</Text>
      <View style={row}>
        {lockedChoice("By the job", job, { payUnit: "job" })}
        {lockedChoice("By the hour", !job, { payUnit: "hour" })}
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        {adjust(false)}
        <View style={{ flex: 1 }}>
          <Field
            key={payUnit}
            label="Whole dollars"
            start="$"
            value={value}
            keyboardType="number-pad"
            onChangeText={change}
            problem={
              valid
                ? undefined
                : "Pay starts at $10 for a job, or $8 an hour, and goes up to $99,999."
            }
          />
        </View>
        {adjust(true)}
      </View>
    </>
  );
}

export const places = {
  // P12 adds photos here. Its hand-off and business switches belong in step two.
  P12Slot: (): ReactNode => null,
};

export function JobFields({ draft, onChange, posted, attempted }: Props & { attempted: boolean }) {
  const lockedChoice = useLockedChoice({ draft, onChange, posted });
  const { title, jobType, kind } = draft;
  const [query, setQuery] = useState("");
  const [all, setAll] = useState(false);
  const [titleTouched, setTitleTouched] = useState(false);
  const [typeTouched, setTypeTouched] = useState(false);
  const search = query.trim().toLowerCase();
  const suggested = search ? [] : suggestions(title);
  const matches = jobTypes.filter(
    (type) =>
      !suggested.includes(type) &&
      (!search ||
        type.toLowerCase().includes(search) ||
        jobSuggestions[type].titleWords.some((word) => word.startsWith(search))),
  );
  const shown = search || all ? matches : matches.slice(0, 8);
  if (jobType && !search && !suggested.includes(jobType) && !shown.includes(jobType))
    shown[7] = jobType;
  function chip(type: JobType) {
    return lockedChoice(type, type === jobType, { jobType: type, suggestedType: false }, () => {
      setQuery("");
    });
  }
  function editTitle(next: string) {
    // Older drafts have no marker. Treat any existing selection as intentional.
    if (jobType && !draft.suggestedType) onChange({ title: next });
    else onChange({ title: next, jobType: suggestions(next)[0] ?? null, suggestedType: true });
  }
  return (
    <>
      <Text weight="bold">Quest type</Text>
      <View style={row}>
        {lockedChoice("Paid job", kind === "paid", { kind: "paid" })}
        {lockedChoice("Help request", kind === "help", { kind: "help" })}
      </View>
      <Text kind="small">
        {kind === "help"
          ? "Unpaid. Helpers still earn a rating."
          : draft.hiringMode === "apply" && draft.options.counterOffersAllowed
            ? "Set a price. Workers can counter-offer."
            : "Set a price."}
      </Text>
      <Field
        label="What needs doing"
        value={title}
        maxLength={80}
        placeholder="Rake and bag the front yard"
        onChangeText={editTitle}
        onBlur={() => {
          setTitleTouched(true);
        }}
        problem={
          (attempted || titleTouched) && !title.trim() ? "Add a short title first" : undefined
        }
      />
      <Field
        label="Details"
        multiline
        maxLength={2000}
        value={draft.description}
        help="Don't put your address here. The worker gets it when you book them."
        onChangeText={(description) => {
          onChange({ description });
        }}
      />
      <places.P12Slot />
      <Field
        label="Job type"
        placeholder="Search job types"
        value={query}
        onChangeText={setQuery}
        onBlur={() => {
          setTypeTouched(true);
        }}
        problem={
          (attempted || (typeTouched && !search)) && !jobType ? "Pick a job type" : undefined
        }
      />
      {suggested.length > 0 && (
        <>
          <Text kind="small">Suggested for “{title}”</Text>
          <View style={row}>{suggested.map(chip)}</View>
        </>
      )}
      <View style={row}>{shown.map(chip)}</View>
      {!shown.length && (
        <Text accessibilityRole="alert">
          No job types match “{query.trim()}”. Try another word.
        </Text>
      )}
      {!search && (
        <Button
          kind="plain"
          size="small"
          label={all ? "Show fewer" : "More types"}
          onPress={() => {
            setAll(!all);
          }}
        />
      )}
      {kind === "paid" && <Pay draft={draft} onChange={onChange} posted={posted} />}
    </>
  );
}
