import { jobHours } from "@questing/shared/posting-limits";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { useNow } from "../../../look/use-view";
import { Text } from "../../../theme/text";
import { useTheme } from "../../../theme/theme";
import { Button } from "../../../ui/button";
import { CalendarSheet } from "./calendar-sheet";
import type { Draft } from "./draft";
import { clockMinutes, jobDays } from "./job-days";
import type { Place } from "./place-lookup";
import { PlaceSheet } from "./place-sheet";

type Fields = Pick<Draft, "day" | "start" | "end" | "place">;
type Times = Pick<Draft, "day" | "start" | "end">;
interface Props {
  accountId: string;
  draft: Fields;
  saved: readonly Place[];
  online: boolean;
  onChange: (patch: Partial<Fields>) => void;
}

const step = jobHours.leastMinutes;
const first = jobHours.earliestStart * 60;
const last = jobHours.latestEnd * 60;
export const dateLabel = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

function duration(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [hours ? `${String(hours)} hr` : "", rest ? `${String(rest)} min` : ""]
    .filter(Boolean)
    .join(" ");
}

export function timeLabel(value: number) {
  const hours = Math.floor(value / 60);
  return `${String(hours % 12 || 12)}:${String(value % 60).padStart(2, "0")} ${hours < 12 ? "AM" : "PM"}`;
}

function Time({
  label,
  value,
  min,
  max,
  change,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  change: (n: number) => void;
}) {
  const { colors } = useTheme();
  function control(delta: number) {
    const next = value + delta;
    const disabled = next < min || next > max;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label} ${String(step)} minutes ${delta < 0 ? "earlier" : "later"}`}
        disabled={disabled}
        accessibilityState={{ disabled }}
        onPress={() => {
          change(next);
        }}
        style={[styles.control, { backgroundColor: colors.surfaceSoft }]}
      >
        <Text kind="heading" color={disabled ? "disabled" : "accentText"}>
          {delta < 0 ? "−" : "+"}
        </Text>
      </Pressable>
    );
  }
  const time = timeLabel(value);
  return (
    <View style={{ flexGrow: 1, gap: 4 }}>
      <Text kind="small" color="muted">
        {label}
      </Text>
      <View style={styles.row}>
        {control(-step)}
        <Text kind="label" accessibilityLiveRegion="polite" accessibilityLabel={label + " " + time}>
          {time}
        </Text>
        {control(step)}
      </View>
    </View>
  );
}

// The form owns all answers. Remount transient fields to cancel lookups on account change.
export function WhenPlace(props: Props) {
  return <FieldsForAccount key={props.accountId} {...props} />;
}

/** The day and the hours. Also on the sheet that edits a quest that is up. */
export function When({
  draft: { day, start, end },
  onChange,
}: {
  draft: Times;
  onChange: (patch: Partial<Times>) => void;
}) {
  const { colors } = useTheme();
  const [isPicking, setIsPicking] = useState(false);
  const now = useNow(false);
  const days = jobDays(now);
  // The last start of the day is half an hour before the last end.
  const isTodayOver = clockMinutes(now) >= last - step;
  function pick(next: string) {
    onChange({ day: next });
    setIsPicking(false);
  }
  function chip(label: string, selected: boolean, press: () => void, disabled = false) {
    return (
      <Pressable
        accessibilityRole="button"
        disabled={disabled}
        accessibilityState={{ selected, disabled }}
        onPress={press}
        style={[
          styles.control,
          {
            paddingHorizontal: 12,
            borderWidth: 1,
            borderColor: selected ? colors.accent : colors.line,
            backgroundColor: selected ? colors.accentSoft : colors.surface,
          },
        ]}
      >
        <Text kind="label" color={disabled ? "disabled" : selected ? "accentText" : "ink"}>
          {label}
        </Text>
      </Pressable>
    );
  }
  const custom = day !== days.today && day !== days.tomorrow;
  return (
    <>
      <Text kind="heading">When</Text>
      <View style={styles.row}>
        {chip(
          "Today",
          day === days.today,
          () => {
            pick(jobDays(new Date()).today);
          },
          isTodayOver,
        )}
        {chip("Tomorrow", day === days.tomorrow, () => {
          pick(jobDays(new Date()).tomorrow);
        })}
        {chip(custom ? dateLabel.format(new Date(day)) : "Pick a date", custom, () => {
          setIsPicking(true);
        })}
      </View>
      <View style={styles.row}>
        <Time
          label="Starts"
          value={start}
          min={first}
          max={last - step}
          change={(next) => {
            // Moving the start keeps the job as long as it was, until the day runs out.
            onChange({ start: next, end: Math.min(last, next + end - start) });
          }}
        />
        <Time
          label="Ends"
          value={end}
          min={first + step}
          max={last}
          change={(next) => {
            onChange({ start: Math.min(start, next - step), end: next });
          }}
        />
      </View>
      <Text kind="small" color="muted">
        {duration(end - start)} window
      </Text>
      {isPicking ? (
        <CalendarSheet
          selected={day}
          onClose={() => {
            setIsPicking(false);
          }}
          onPick={pick}
        />
      ) : null}
    </>
  );
}

function FieldsForAccount({ draft, saved, online, onChange }: Props) {
  const { place } = draft;
  const [isPicking, setIsPicking] = useState(false);
  function close() {
    setIsPicking(false);
  }
  return (
    <View style={{ gap: 12 }}>
      <When draft={draft} onChange={onChange} />
      <Text kind="heading">Place</Text>
      <View style={styles.row}>
        {place ? <Text kind="label">Your place · {place.town}</Text> : null}
        <Button
          kind="second"
          size="small"
          label={place ? "Change" : "Add the address"}
          onPress={() => {
            setIsPicking(true);
          }}
        />
      </View>
      <Text kind="small" color="muted">
        The one you book gets the address.
      </Text>
      {isPicking ? (
        <PlaceSheet
          saved={saved}
          online={online}
          onClose={close}
          onPick={(next) => {
            onChange({ place: next });
            close();
          }}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 },
  control: {
    minHeight: 44,
    minWidth: 44,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },
});
