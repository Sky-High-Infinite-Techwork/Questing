import { jobMonthsAhead } from "@questing/shared/posting-limits";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { Text } from "../../../theme/text";
import { useTheme } from "../../../theme/theme";
import { Sheet } from "../../../ui/sheet";
import { dayKey, jobDays } from "./job-days";

const monthTitle = new Intl.DateTimeFormat("en-US", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const dayLabel = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const cell = { width: "14.2857%", alignItems: "center", justifyContent: "center" } as const;

interface Props {
  selected: string;
  onPick: (day: string) => void;
  onClose: () => void;
}

// Mount on open. The form closes the sheet on a pick, just like PlaceSheet.
export function CalendarSheet({ selected, onPick, onClose }: Props) {
  const { colors } = useTheme();
  const [offset, setOffset] = useState(0);
  const [days, setDays] = useState(() => jobDays(new Date()));
  const dates = days.monthDates(offset);
  const first = dates[0];
  if (!first) throw new Error("Calendar month has no days");
  function pick(day: string) {
    // A sheet left open overnight must not accept yesterday.
    const current = jobDays(new Date());
    if (day < current.today) {
      setDays(current);
      setOffset(0);
      return;
    }
    onPick(day);
  }

  return (
    <Sheet isOpen onClose={onClose} title={monthTitle.format(first)}>
      <View style={{ flexDirection: "row", justifyContent: "flex-end" }}>
        {[-1, 1].map((step) => {
          const next = offset + step;
          const disabled = next < 0 || next > jobMonthsAhead;
          return (
            <Pressable
              key={step}
              accessibilityRole="button"
              accessibilityLabel={step < 0 ? "Previous month" : "Next month"}
              disabled={disabled}
              accessibilityState={{ disabled }}
              onPress={() => {
                setOffset(next);
              }}
              style={{
                width: 44,
                height: 44,
                alignItems: "center",
                justifyContent: "center",
                opacity: disabled ? 0.35 : 1,
              }}
            >
              <Text kind="title">{step < 0 ? "‹" : "›"}</Text>
            </Pressable>
          );
        })}
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
        {weekdays.map((name) => (
          <View key={name} style={cell}>
            <Text kind="small" color="muted" accessible={false}>
              {name[0]}
            </Text>
          </View>
        ))}
        {weekdays.slice(0, first.getUTCDay()).map((name) => (
          <View key={"blank" + name} style={cell} />
        ))}
        {dates.map((date) => {
          const key = dayKey(date);
          const disabled = key < days.today;
          const active = !disabled && key === selected;
          const today = key === days.today;
          return (
            <Pressable
              key={key}
              accessibilityRole="button"
              accessibilityLabel={
                today ? "Today" : key === days.tomorrow ? "Tomorrow" : dayLabel.format(date)
              }
              accessibilityState={{ selected: active, disabled }}
              disabled={disabled}
              onPress={() => {
                pick(key);
              }}
              style={[
                cell,
                {
                  minHeight: 44,
                  borderRadius: 12,
                  borderWidth: 1.5,
                  borderColor: today ? colors.accent : "transparent",
                  backgroundColor: active ? colors.accent : "transparent",
                },
              ]}
            >
              <Text kind="label" color={active ? "onAccent" : disabled ? "muted" : "ink"}>
                {date.getUTCDate()}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </Sheet>
  );
}
