import { useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";

import { useLink } from "../../store/screens/message";
import { Logo } from "../../theme/logo";
import { Text } from "../../theme/text";
import { useTheme } from "../../theme/theme";
import { useAnnounce } from "../../ui/announce";
import { Button } from "../../ui/button";

type OutageProps = ({ at: "down" } | { at: "planned"; endsAt: string }) & {
  /** Probe availability only. The outbox alone owns pending sends. */
  onCheck: () => Promise<void>;
  /** Pass null for signed-out people and those who chose to verify later. */
  onSafety: (() => void) | null;
};

type RecoveryProps = { at: "bad-link"; onMap: () => void; onHome: () => void } | OutageProps;

function heading(props: RecoveryProps) {
  switch (props.at) {
    case "bad-link":
      return "That link doesn’t work";
    case "down":
      return "Questing is down for a moment";
    case "planned": {
      // outage supplies a validated end instant. Show the time on this phone.
      const end = new Date(props.endsAt);
      const hour = end.getHours();
      const minutes = String(end.getMinutes()).padStart(2, "0");
      return `Back at ${String(hour % 12 || 12)}:${minutes} ${hour < 12 ? "AM" : "PM"}`;
    }
  }
}

const detail = {
  "bad-link": "The quest may be finished or taken down.",
  down: "It’s not your phone or your signal, and we’re on it. Anything waiting to send is safe on this phone.",
  planned: "We’re doing planned work tonight. Quests, chats and pay are safe.",
};

export function Recovery(props: RecoveryProps) {
  const { colors } = useTheme();
  const title = heading(props);
  useAnnounce(title);
  return (
    <SafeAreaView style={[styles.page, { backgroundColor: colors.background }]}>
      <View style={styles.brand}>
        <View style={[styles.tile, { backgroundColor: colors.accent }]}>
          <Logo size={32} />
        </View>
        <Text weight="heavy">Questing</Text>
      </View>
      <ScrollView contentContainerStyle={styles.middle}>
        <Text kind="screenTitle" accessibilityRole="header" accessibilityLiveRegion="polite">
          {title}
        </Text>
        <Text kind="intro" color="muted">
          {detail[props.at]}
        </Text>
        <View style={styles.actions}>
          {props.at === "bad-link" ? (
            <>
              <Button label="Find work near me" onPress={props.onMap} />
              <Button kind="second" label="Go to Home" onPress={props.onHome} />
            </>
          ) : (
            <Retry onCheck={props.onCheck} />
          )}
        </View>
      </ScrollView>
      {props.at !== "bad-link" && <Help onSafety={props.onSafety} />}
    </SafeAreaView>
  );
}

function Retry({ onCheck }: Pick<OutageProps, "onCheck">) {
  const checking = useRef(false);
  const [busy, setBusy] = useState(false);

  async function check() {
    if (checking.current) return;
    checking.current = true;
    setBusy(true);
    try {
      await onCheck();
    } catch {
      // A failed probe leaves the current notice in place. Don't expose diagnostics.
      return;
    } finally {
      checking.current = false;
      setBusy(false);
    }
  }

  return (
    <Button
      label={busy ? "Trying…" : "Try again"}
      isBusy={busy}
      onPress={() => {
        void check();
      }}
    />
  );
}

function Help({ onSafety }: Pick<OutageProps, "onSafety">) {
  const { colors } = useTheme();
  const { open, hasFailed } = useLink("tel:911");
  const failure = hasFailed ? "We couldn’t open the phone app. Dial 911 yourself." : undefined;
  useAnnounce(failure);
  return (
    <View style={styles.actions}>
      {failure && (
        <Text kind="label" color="danger" accessibilityRole="alert">
          {failure}
        </Text>
      )}
      {onSafety && (
        <Pressable
          accessibilityRole="button"
          onPress={onSafety}
          style={[styles.help, { backgroundColor: colors.surface, borderColor: colors.line }]}
        >
          <Svg width={18} height={18} viewBox="0 0 24 24" accessible={false}>
            <Path
              d="M12.7 1.9c-.4-.2-.9-.2-1.4 0L4.6 4.4c-.8.3-1.3 1-1.3 1.8v5.6c0 5 3.8 8.7 8.1 10.4.4.1.8.1 1.2 0 4.3-1.7 8.1-5.4 8.1-10.4V6.2c0-.8-.5-1.5-1.3-1.8z"
              fill={colors.ink}
              opacity={0.42}
            />
            <Path
              d="M12 1.7c-.2 0-.5.1-.7.2L4.6 4.4c-.8.3-1.3 1-1.3 1.8v5.6c0 5 3.8 8.7 8.1 10.4.2.1.4.1.6.1z"
              fill={colors.ink}
            />
          </Svg>
          <Text kind="button" weight="bold">
            Safety
          </Text>
        </Pressable>
      )}
      <Pressable
        accessibilityRole="button"
        onPress={open}
        style={[
          styles.help,
          { backgroundColor: colors.surface, borderColor: colors.danger, borderWidth: 2 },
        ]}
      >
        <Text kind="button" color="danger">
          Call 911
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, paddingHorizontal: 18, paddingVertical: 14 },
  brand: { flexDirection: "row", alignItems: "center", gap: 9, minHeight: 40 },
  tile: { borderRadius: 10 },
  middle: { flexGrow: 1, justifyContent: "center", gap: 12, paddingVertical: 20 },
  actions: { gap: 10, paddingTop: 12 },
  help: {
    minHeight: 54,
    borderRadius: 18,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 8,
  },
});
