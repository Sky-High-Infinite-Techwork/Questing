// The Notifications section in Settings. Its caller keeps the fixture across both entry paths.
import { Pressable, StyleSheet, View } from "react-native";
import Svg, { Path } from "react-native-svg";

import { Text } from "../../../theme/text";
import { useTheme } from "../../../theme/theme";
import { Icon } from "../../../ui/icon";
import { SendingLine } from "../../../ui/sending-line";
import { SkeletonRows } from "../../../ui/skeleton";
import { Empty, LoadProblem } from "../../../ui/states";
import { StatusLine } from "../../../ui/status-line";
import { change, starts, ends, type Alert, type Preferences, type Tap } from "./preferences";

type Loaded = {
  state: Preferences;
  update: (apply: (current: Preferences) => Preferences) => void;
  status: "updating" | "failed" | "noSignal" | null;
};
type Props =
  Loaded | { state?: never; status: "updating" | "failed" | "noSignal"; retry: () => void };

export function NotificationSettings(props: Props) {
  const { colors, card } = useTheme();
  if (!props.state) {
    if (props.status === "updating") return <SkeletonRows count={5} label="Notifications" />;
    if (props.status === "noSignal") return <Empty title="Connect to load your settings." />;
    return <LoadProblem what="your settings" onRetry={props.retry} />;
  }
  const { state, update, status } = props;
  const { town, travelRadiusMiles, quiet } = state.current;
  function select(tap: Tap) {
    update((current) => change(current, tap, status === "noSignal"));
  }
  function row(field: Alert | "quiet", label: string, hint: string, divider = true) {
    const checked = field === "quiet" ? quiet.on : state.current[field];
    const track = checked ? colors.accent : colors.track;
    const thumb = checked ? colors.onAccent : colors.muted;
    const alignItems = checked ? "flex-end" : "flex-start";
    const pending = state.queue.findLast((next) => next.field === field);
    const own =
      field === "quiet" ? "Waiting to send. Your last saved hours still apply." : undefined;
    const sending = field !== "quiet" && pending?.immediate && status !== "noSignal";
    return (
      <View style={[styles.row, divider && { borderTopWidth: 1, borderColor: colors.line }]}>
        <Pressable
          accessibilityRole="switch"
          accessibilityLabel={label}
          accessibilityHint={hint}
          accessibilityState={{ checked }}
          onPress={() => {
            select(field);
          }}
          style={{ minHeight: 44, flexDirection: "row", gap: 12, alignItems: "center" }}
        >
          <View style={{ flex: 1, gap: 2 }}>
            <Text kind="label">{label}</Text>
            <Text kind="small" color="muted">
              {hint}
            </Text>
          </View>
          <View style={[styles.track, { backgroundColor: track, alignItems }]}>
            <View style={[styles.thumb, { backgroundColor: thumb }]} />
          </View>
        </Pressable>
        {pending && <SendingLine sending={sending ? { at: "sending" } : { at: "waiting", own }} />}
        {state.refused.includes(field) && (
          <StatusLine status="failed" own="Couldn’t save this. Try again." />
        )}
      </View>
    );
  }
  function hours<T extends number>(
    label: "Starts" | "Ends",
    choices: readonly T[],
    picked: T,
    makeTap: (hour: T) => Tap,
  ) {
    return (
      <View style={{ gap: 8 }}>
        <Text kind="label">{label}</Text>
        <View
          accessibilityRole="radiogroup"
          accessibilityLabel={label}
          style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}
        >
          {choices.map((hour) => {
            const name = String(hour) + (label === "Starts" ? " PM" : " AM");
            const checked = hour === picked;
            return (
              <Pressable
                key={hour}
                accessibilityRole="radio"
                accessibilityLabel={name}
                accessibilityState={{ checked }}
                onPress={() => {
                  if (!checked) select(makeTap(hour));
                }}
                style={[
                  styles.chip,
                  { backgroundColor: checked ? colors.accent : colors.surfaceSoft },
                ]}
              >
                {checked && <Icon name="check" color={colors.onAccent} size={16} />}
                <Text kind="label" color={checked ? "onAccent" : "ink"}>
                  {name}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    );
  }
  return (
    <>
      <Text kind="heading" accessibilityRole="header">
        Notifications
      </Text>
      <StatusLine status={status} savedAt={state.saved.savedAt} />
      <View style={[card, { paddingHorizontal: 16 }]}>
        {row(
          "notifyNearby",
          "New quests near me",
          `Within ${travelRadiusMiles.toLocaleString("en-US")} mi of ${town}`,
          false,
        )}
        {row("notifyMessages", "Messages", "Quest chats and offers")}
        {row("notifyPayouts", "Payouts", "When money is on the way")}
        {row("notifyFavorites", "Favorites", "When someone you favorited posts a quest")}
      </View>
      <View style={[card, { paddingHorizontal: 16 }]}>
        {row(
          "quiet",
          "Quiet hours",
          quiet.on
            ? `On from ${String(quiet.start)} PM to ${String(quiet.end)} AM`
            : "No sounds or buzzing at night",
          false,
        )}
        {quiet.on && (
          <View style={{ gap: 12, paddingBottom: 16 }}>
            {hours("Starts", starts, quiet.start, (start) => ({ start }))}
            {hours("Ends", ends, quiet.end, (end) => ({ end }))}
            <Text kind="small" color="muted">
              Mountain time
            </Text>
          </View>
        )}
      </View>
      <View style={[styles.note, { backgroundColor: colors.accentSoft }]}>
        <Svg accessible={false} width={18} height={18} viewBox="0 0 24 24">
          <Path
            fill={colors.accentText}
            opacity={0.42}
            d="M12.7 1.9c-.4-.2-.9-.2-1.4 0L4.6 4.4c-.8.3-1.3 1-1.3 1.8v5.6c0 5 3.8 8.7 8.1 10.4.4.1.8.1 1.2 0 4.3-1.7 8.1-5.4 8.1-10.4V6.2c0-.8-.5-1.5-1.3-1.8z"
          />
          <Path
            fill={colors.accentText}
            d="M12 1.7c-.2 0-.5.1-.7.2L4.6 4.4c-.8.3-1.3 1-1.3 1.8v5.6c0 5 3.8 8.7 8.1 10.4.2.1.4.1.6.1z"
          />
        </Svg>
        <Text kind="small" color="accentText" style={{ flex: 1 }}>
          During quiet hours, Questing still sends safety alerts. Your phone’s own settings can
          still block or silence notifications.
        </Text>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  chip: {
    minHeight: 44,
    minWidth: 44,
    borderRadius: 22,
    paddingHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  note: { flexDirection: "row", gap: 10, padding: 16, borderRadius: 16 },
  row: { paddingVertical: 12, gap: 6 },
  track: { width: 50, padding: 3, borderRadius: 15 },
  thumb: { width: 24, height: 24, borderRadius: 12 },
});
